package dev.mapstudio;

import net.minecraft.core.BlockPos;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.server.level.ServerChunkCache;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.TicketType;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.storage.LevelResource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

import static dev.mapstudio.Patch.require;

/**
 * One chunk at a time. A preview reads an already loaded chunk or the server's
 * asynchronous region store, never getChunk(..., true). Only writes use a ticket.
 */
final class ChunkAccess implements AutoCloseable {
    private static final TicketType<ChunkPos> TICKET = TicketType.create("mapstudio_job",
            Comparator.comparingLong((ChunkPos p) -> p.toLong()));

    private final ServerChunkCache source;
    private final Path regions;
    private ChunkPos reading, held;
    private CompletableFuture<Optional<CompoundTag>> future;
    private DiskChunk disk;
    private int waiting;
    private int waitTick = -1;

    ChunkAccess(ServerLevel level) {
        source = level.getChunkSource();
        regions = DimensionType.getStorageFolder(level.dimension(),
                level.getServer().getWorldPath(LevelResource.ROOT)).resolve("region");
    }

    record Sample(BlockState state, boolean storedEntity) { }

    Sample inspect(BlockPos where, int tick) {
        int x = where.getX() >> 4, z = where.getZ() >> 4;
        LevelChunk live = source.getChunkNow(x, z);
        if (live != null) {
            resetRead();
            return sample(live, where);
        }
        if (reading == null || reading.x != x || reading.z != z) {
            resetRead();
            reading = new ChunkPos(x, z);
            // The default region reader can create an empty .mca on a cache miss.
            Path file = regions.resolve("r." + reading.getRegionX() + "." + reading.getRegionZ() + ".mca");
            if (!Files.isRegularFile(file)) throw notReady(reading);
            future = source.chunkMap.read(reading);
        }
        if (disk == null) {
            if (!future.isDone()) {
                await(tick, reading);
                return null;
            }
            disk = new DiskChunk(reading, future.join().orElseThrow(() -> notReady(reading)));
        }
        return disk.sample(where);
    }

    LevelChunk writable(BlockPos where, int tick) {
        int x = where.getX() >> 4, z = where.getZ() >> 4;
        if (held == null || x != held.x || z != held.z) {
            release();
            resetRead();
            held = new ChunkPos(x, z);
            source.addRegionTicket(TICKET, held, 0, held);
        }
        LevelChunk chunk = source.getChunkNow(x, z);
        if (chunk == null) await(tick, held);
        else waiting = 0;
        return chunk;
    }

    static Sample sample(LevelChunk chunk, BlockPos where) {
        return new Sample(chunk.getBlockState(where),
                chunk.getBlockEntities().containsKey(where) || chunk.getBlockEntityNbt(where) != null);
    }

    private void await(int tick, ChunkPos key) {
        if (tick != waitTick) {
            waitTick = tick;
            waiting++;
        }
        if (waiting > 1200) throw new IllegalStateException("等待区块超时 " + key);
    }

    private static IllegalArgumentException notReady(ChunkPos cp) {
        return new IllegalArgumentException("区块 " + cp + " 尚未完整生成。请先在目标整合包中生成该区域并保存，再检查。");
    }

    private void resetRead() {
        reading = null;
        future = null;
        disk = null;
        waiting = 0;
    }

    private void release() {
        if (held != null) {
            source.removeRegionTicket(TICKET, held, 0, held);
            held = null;
        }
    }

    @Override public void close() {
        release();
        resetRead();
    }

    /** The accepted storage format is specifically Java 1.20.1, with padded palette words. */
    static final class DiskChunk {
        private final ListTag sections;
        private final Set<Long> entities = new HashSet<>();
        private int active = Integer.MIN_VALUE;
        private BlockState[] palette;
        private long[] data;
        private int bits;

        DiskChunk(ChunkPos pos, CompoundTag tag) {
            String status = tag.getString("Status");
            if (!status.equals("minecraft:full") && !status.equals("full")) throw notReady(pos);
            require(tag.getInt("DataVersion") == Patch.DATA_VERSION,
                    "区块 " + pos + " 的版本不符。请先在 1.20.1 中打开存档副本并完成该区域升级。");
            require(tag.contains("xPos", Tag.TAG_INT) && tag.contains("zPos", Tag.TAG_INT)
                    && tag.getInt("xPos") == pos.x && tag.getInt("zPos") == pos.z, "区块坐标不一致。");
            sections = tag.getList("sections", Tag.TAG_COMPOUND);
            require(!sections.isEmpty(), "区块不含方块段。");
            for (Tag t : tag.getList("block_entities", Tag.TAG_COMPOUND)) {
                CompoundTag block = (CompoundTag) t;
                entities.add(BlockPos.asLong(block.getInt("x"), block.getInt("y"), block.getInt("z")));
            }
        }

        private void select(int section) {
            CompoundTag cells = null;
            for (Tag entry : sections) {
                CompoundTag tag = (CompoundTag) entry;
                if (tag.contains("Y") && tag.getByte("Y") == section) {
                    require(cells == null, "发现重复方块段。");
                    cells = tag.getCompound("block_states");
                }
            }
            require(cells != null, "存档缺少目标方块段，请在整合包中加载目标位置。");
            ListTag states = cells.getList("palette", Tag.TAG_COMPOUND);
            require(!states.isEmpty() && states.size() <= 4096, "方块段调色板无效。");
            palette = new BlockState[states.size()];
            for (int i = 0; i < states.size(); i++) {
                CompoundTag state = states.getCompound(i);
                String name = state.getString("Name");
                CompoundTag props = state.getCompound("Properties");
                if (!props.isEmpty()) {
                    StringBuilder text = new StringBuilder(name).append('[');
                    for (String key : props.getAllKeys()) text.append(key).append('=').append(props.getString(key)).append(',');
                    text.setCharAt(text.length() - 1, ']');
                    name = text.toString();
                }
                palette[i] = States.parse(name);
            }
            bits = Math.max(4, 32 - Integer.numberOfLeadingZeros(palette.length - 1));
            int count = 64 / bits;
            data = cells.getLongArray("data");
            require(palette.length == 1 || data.length == (4096 + count - 1) / count, "方块段数据长度无效。");
            active = section;
        }

        Sample sample(BlockPos p) {
            if (active != (p.getY() >> 4)) select(p.getY() >> 4);
            int n = 0;
            if (palette.length > 1) {
                int offset = (p.getY() & 15) * 256 + (p.getZ() & 15) * 16 + (p.getX() & 15);
                int per = 64 / bits;
                n = (int) (data[offset / per] >>> (offset % per * bits)) & ((1 << bits) - 1);
                require(n < palette.length, "方块段状态索引无效。");
            }
            return new Sample(palette[n], entities.contains(p.asLong()));
        }
    }
}
