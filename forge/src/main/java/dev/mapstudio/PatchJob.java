package dev.mapstudio;

import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

import static dev.mapstudio.Patch.require;

/** Validate the entire patch first. Always re-check the live old value immediately before each write. */
final class PatchJob extends Work {
    enum Phase { READ, RESOLVE, CHECK, RECORD, PLACE, VERIFY }
    private static final int WINDOW = 2048;
    private static final int WRITE_LIMIT = 256;
    private static final int SCAN_LIMIT = 4096;
    private static final int FLAGS = Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE | Block.UPDATE_SUPPRESS_DROPS;

    private final boolean apply, confirmed, undo;
    private final String name;
    private final CompletableFuture<Patch> pending;
    private final List<Patch.Row> reverse = new ArrayList<>();
    private final List<String> reverseNames = new ArrayList<>();
    private final List<BlockState> reverseStates = new ArrayList<>();
    private final List<ResourceLocation> biomeNames = new ArrayList<>();
    private final List<Holder<Biome>> biomeStates = new ArrayList<>();
    private final Map<BlockState, Integer> index = new IdentityHashMap<>();
    private final BlockPos.MutableBlockPos cursor = new BlockPos.MutableBlockPos();

    private Phase phase = Phase.READ;
    private ServerLevel level;
    private ChunkAccess chunks;
    private Patch patch;
    private BlockState[] palette;
    private String journal;
    private CompletableFuture<Integer> flush;
    private int pos, verified, modified, noop, unbased, conflicts, allowed, attempted;
    private int biomeTotal, biomeWritten;
    private String firstIssue;

    PatchJob(CommandSourceStack sender, String name, boolean undo, boolean apply, boolean confirmed) {
        super(sender);
        this.name = PatchFiles.checked(name);
        this.undo = undo;
        this.apply = apply;
        this.confirmed = confirmed;
        require(!undo || !apply || confirmed, "请先检查回退包，再用 confirm 执行回退。");
        pending = async(() -> {
            Patch packet = files.load(name, undo);
            if (!undo) return packet;
            int prefix = files.readCheckpoint(name, packet.rows().length);
            return prefix == packet.rows().length ? packet
                    : new Patch(packet.dimension(), packet.palette(), packet.biomePalette(), Arrays.copyOf(packet.rows(), prefix));
        });
    }

    String journal() { return journal; }
    int modified() { return modified; }
    int biomeWritten() { return biomeWritten; }
    Phase phase() { return phase; }

    @Override String status() {
        String stage = switch (phase) {
            case READ -> "读取施工包";
            case RESOLVE -> "核对方块与群系目录 " + pos + "/" + (palette.length + patch.biomePalette().size());
            case CHECK -> "校验存档 " + pos + "/" + patch.rows().length + "，冲突 " + conflicts;
            case RECORD -> "保存回退记录";
            case PLACE -> "已放置 " + modified + "/" + reverse.size();
            case VERIFY -> "回读方块与群系 " + verified + "/" + reverse.size();
        };
        return name + " · " + stage;
    }

    @Override String recovery() {
        if (attempted == 0) return "";
        String count = success() ? "" : " 已尝试写入 " + attempted + " 项，最后位置 " + reverse.get(attempted - 1).location() + "。";
        return count + " 检查回退请用 /mapstudio undo " + journal;
    }

    @Override void onEnd() {
        try {
            if (chunks != null) chunks.close();
        } finally {
            // A failed client biome refresh must not widen the rollback window.
            checkpointAttempts();
        }
    }

    private void checkpointAttempts() {
        if (journal != null && attempted < reverse.size()) {
            // Serialize after any pending window record. Undo is queued on this same executor.
            int finalCount = attempted;
            var complete = async(() -> {
                files.checkpoint(journal, finalCount);
                return finalCount;
            });
            // A canceled file export may still be large, but no blocks were touched in that case.
            if (attempted != 0 || phase != Phase.RECORD) complete.join();
        }
    }

    @Override void advance(long deadline) {
        switch (phase) {
            case READ -> start();
            case RESOLVE -> resolve(deadline);
            case CHECK -> preflight(deadline);
            case RECORD -> recorded();
            case PLACE, VERIFY -> writeAndVerify(deadline);
        }
    }

    private void start() {
        if (!pending.isDone()) return;
        patch = pending.join();
        level = server.getLevel(ResourceKey.create(Registries.DIMENSION, States.key(patch.dimension())));
        require(level != null, "当前存档没有施工包的维度。");
        require(level == sender.getLevel(), "当前命令所在维度与施工包不同，请在 " + patch.dimension() + " 执行。");
        chunks = new ChunkAccess(level);
        palette = new BlockState[patch.palette().size()];
        phase = Phase.RESOLVE;
    }

    private void resolve(long deadline) {
        int limit = 1024;
        int total = palette.length + patch.biomePalette().size();
        var registry = level.registryAccess().registryOrThrow(Registries.BIOME);
        do {
            if (pos < palette.length) {
                BlockState state = States.parse(patch.palette().get(pos));
                require(state.getBlock().isEnabled(level.enabledFeatures()), "当前存档未启用施工包中的方块。");
                palette[pos] = state;
            } else {
                var id = States.key(patch.biomePalette().get(pos - palette.length));
                var value = registry.getHolder(ResourceKey.create(Registries.BIOME, id))
                        .orElseThrow(() -> new IllegalArgumentException("当前世界没有注册群系 " + id + "。请核对整合包。"));
                biomeNames.add(id);
                biomeStates.add(value);
            }
            pos++;
        } while (pos < total && --limit > 0 && System.nanoTime() < deadline);
        if (pos == total) {
            pos = 0;
            phase = Phase.CHECK;
        }
    }

    private void checkPosition(Patch.Row row) {
        cursor.set(row.x(), row.y(), row.z());
        if (level.isOutsideBuildHeight(cursor) || !level.getWorldBorder().isWithinBounds(cursor) ||
                row.biome() && (level.isOutsideBuildHeight(row.y() + 3)
                        || !level.getWorldBorder().isWithinBounds(cursor.offset(3, 3, 3)))) {
            throw new IllegalArgumentException("位置超出维度高度或世界边界 " + row.location());
        }
    }

    private void preflight(long deadline) {
        int limit = SCAN_LIMIT;
        do {
            Patch.Row row = patch.rows()[pos];
            checkPosition(row);
            if (row.biome()) {
                var now = chunks.inspectBiome(cursor, tick);
                if (now == null) return;
                biomeTotal++;
                if (now.equals(biomeNames.get(row.next()))) noop++;
                else if (!now.equals(biomeNames.get(row.expected()))) {
                    report(row, "原群系冲突，预期 " + biomeNames.get(row.expected()) + "，游戏内为 " + now);
                } else if (apply) {
                    reverse.add(new Patch.Row(row.x(), row.y(), row.z(), row.expected(), row.next(), true));
                }
                pos++;
                continue;
            }
            ChunkAccess.Sample sample = chunks.inspect(cursor, tick);
            if (sample == null) return;
            BlockState now = sample.state(), next = palette[row.next()];
            if (now == next) {
                noop++;
            } else if (now.hasBlockEntity() || sample.storedEntity() || next.hasBlockEntity()) {
                report(row, "含方块实体，不能自动覆盖或放置");
            } else if (row.expected() >= 0 && now != palette[row.expected()]) {
                report(row, "原值冲突，预期 " + States.name(palette[row.expected()]) + "，游戏内为 " + States.name(now));
            } else {
                if (row.expected() < 0 && !now.isAir()) unbased++;
                if (apply) reverse.add(new Patch.Row(row.x(), row.y(), row.z(), intern(now), intern(next)));
            }
            pos++;
        } while (pos < patch.rows().length && --limit > 0 && System.nanoTime() < deadline);
        if (pos != patch.rows().length) return;
        chunks.close();
        int changed = pos - noop - conflicts;
        // Preserve v1 command output for clients that read the existing log.
        String scope = biomeTotal == 0 ? pos + " 格" : (pos - biomeTotal) + " 格方块、" + biomeTotal + " 个群系单元";
        String summary = "检查 " + scope + "，待写入 " + changed
                + "，已经一致 " + noop + "，冲突 " + conflicts + "。";
        if (conflicts > 0) {
            finish(false, summary + " 首处问题 " + firstIssue + "。未写入。");
            return;
        }
        String confirm = " /mapstudio " + (undo ? "undo " : "apply ") + name + " confirm";
        if (unbased > 0 && !confirmed) {
            finish(!apply, summary + " " + unbased + " 格非空气且无原值。备份并确认后用" + confirm);
            return;
        }
        if (!apply || changed == 0) {
            finish(true, summary + (undo && changed > 0 ? " 确认回退用" + confirm : ""));
            return;
        }
        journal = PatchFiles.newId();
        var inverseBiomes = reverse.stream().anyMatch(Patch.Row::biome) ? patch.biomePalette() : List.<String>of();
        Patch inverse = new Patch(patch.dimension(), reverseNames, inverseBiomes, reverse.toArray(Patch.Row[]::new));
        int firstBatch = Math.min(reverse.size(), WINDOW);
        flush = async(() -> {
            files.writeInverse(journal, inverse);
            files.checkpoint(journal, firstBatch);
            return firstBatch;
        });
        phase = Phase.RECORD;
    }

    private void report(Patch.Row row, String error) {
        conflicts++;
        if (firstIssue == null) firstIssue = row.location() + " " + error;
    }

    private int intern(BlockState state) {
        Integer found = index.get(state);
        if (found != null) return found;
        int n = reverseNames.size();
        require(n < Patch.MAX_PALETTE, "回退记录方块状态过多，请拆分导出。");
        String name = States.name(state);
        require(name.length() <= Patch.MAX_COMPONENT && States.parse(name) == state, "方块状态无法无损回退。");
        index.put(state, n);
        reverseNames.add(name);
        reverseStates.add(state);
        return n;
    }

    private void recorded() {
        if (!flush.isDone()) return;
        allowed = flush.join();
        send("回退记录 " + journal + " 已落盘，开始分批写入 " + reverse.size() + " 项。", false);
        phase = Phase.PLACE;
        pos = 0;
        flush = null;
    }

    private void writeAndVerify(long deadline) {
        if (flush != null) {
            if (!flush.isDone()) return;
            allowed = flush.join();
            flush = null;
        }
        int writes = WRITE_LIMIT, reads = SCAN_LIMIT;
        do {
            if (phase == Phase.VERIFY) {
                // Hold the ticket until the entire chunk has been read back. A region read
                // immediately after an unload may still return the pre-save contents.
                Patch.Row row = reverse.get(verified);
                cursor.set(row.x(), row.y(), row.z());
                LevelChunk chunk = chunks.writable(cursor, tick);
                if (chunk == null) return;
                if (row.biome() ? !ChunkAccess.biome(chunk, cursor).equals(biomeNames.get(row.expected()))
                        : chunk.getBlockState(cursor) != reverseStates.get(row.expected())) {
                    throw new IllegalStateException("回读时内容已改变，停止施工 " + row.location());
                }
                if (++verified == pos) {
                    chunks.close();
                    if (pos == reverse.size()) {
                        String counts = biomeTotal == 0 ? modified + " 格，原本一致 " + noop + " 格"
                                : (modified - biomeWritten) + " 格方块、" + biomeWritten + " 个群系单元，原本一致 " + noop + " 项";
                        finish(true, (undo ? "回退" : "施工") + "已写入 " + counts + "。请正常保存退出。");
                        return;
                    }
                    phase = Phase.PLACE;
                }
                if (--reads == 0) return;
                continue;
            }
            if (pos == allowed) {
                int next = Math.min(allowed + WINDOW, reverse.size());
                flush = async(() -> {
                    files.checkpoint(journal, next);
                    return next;
                });
                return;
            }
            Patch.Row row = reverse.get(pos);
            checkPosition(row);
            LevelChunk chunk = chunks.writable(cursor, tick);
            if (chunk == null) return;
            // Reverse rows contain the previous value in "next" and the planned value in "expected".
            if (row.biome()) {
                if (!ChunkAccess.biome(chunk, cursor).equals(biomeNames.get(row.next()))) {
                    throw new IllegalArgumentException("校验后原群系发生变化，已停止 " + row.location());
                }
                attempted = ++pos;
                chunks.placeBiome(chunk, cursor, biomeStates.get(row.expected()));
                if (!ChunkAccess.biome(chunk, cursor).equals(biomeNames.get(row.expected()))) {
                    throw new IllegalStateException("群系写入未生效，已停止 " + row.location());
                }
                biomeWritten++;
            } else {
                ChunkAccess.Sample current = ChunkAccess.sample(chunk, cursor);
                if (current.storedEntity() || current.state() != reverseStates.get(row.next())) {
                    throw new IllegalArgumentException("校验后原方块发生变化，已停止 " + row.location());
                }
                BlockState next = reverseStates.get(row.expected());
                attempted = ++pos;
                BlockPos placed = cursor.immutable();
                if (!level.setBlock(placed, next, FLAGS) || level.getBlockState(placed) != next) {
                    throw new IllegalStateException("方块被游戏或模组拒绝，已停止 " + row.location());
                }
            }
            modified++;
            if (pos == reverse.size() || row.chunkX() != reverse.get(pos).chunkX()
                    || row.chunkZ() != reverse.get(pos).chunkZ()) {
                phase = Phase.VERIFY;
            }
            if (--writes == 0) return;
        } while (System.nanoTime() < deadline);
    }
}
