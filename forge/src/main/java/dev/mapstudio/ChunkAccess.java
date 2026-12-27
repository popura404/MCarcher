package dev.mapstudio;

import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerChunkCache;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.TicketType;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.storage.LevelResource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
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
    private final Registry<Biome> biomes;
    private final Path regions;
    private ChunkPos reading, held;
    private CompletableFuture<Optional<CompoundTag>> future;
    private DiskChunk disk;
    private LevelChunk biomeDirty;
    private int waiting;
    private int waitTick = -1;

    ChunkAccess(ServerLevel level) {
        source = level.getChunkSource();
        biomes = level.registryAccess().registryOrThrow(Registries.BIOME);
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
        DiskChunk stored = stored(x, z, tick);
        return stored == null ? null : stored.sample(where);
    }

    ResourceLocation inspectBiome(BlockPos where, int tick) {
        int x = where.getX() >> 4, z = where.getZ() >> 4;
        LevelChunk live = source.getChunkNow(x, z);
        if (live != null) {
            resetRead();
            return biome(live, where);
        }
        DiskChunk stored = stored(x, z, tick);
        return stored == null ? null : stored.biome(where);
    }

    private DiskChunk stored(int x, int z, int tick) {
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
            disk = new DiskChunk(reading, future.join().orElseThrow(() -> notReady(reading)), biomes);
        }
        return disk;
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

    static ResourceLocation biome(LevelChunk chunk, BlockPos where) {
        // Level.getBiome samples a jittered neighbouring cell.
        return chunk.getNoiseBiome(where.getX() >> 2, where.getY() >> 2, where.getZ() >> 2)
                .unwrapKey().orElseThrow(() -> new IllegalArgumentException("目标位置的群系没有注册 ID。")).location();
    }

    void placeBiome(LevelChunk chunk, BlockPos where, Holder<Biome> next) {
        var section = chunk.getSection(chunk.getSectionIndex(where.getY()));
        var previous = section.getBiomes();
        int qx = (where.getX() & 15) >> 2, qy = (where.getY() & 15) >> 2, qz = (where.getZ() & 15) >> 2;
        // The vanilla resolver sees local [0, 4) because the offsets are zero.
        // Preserve the other 63 cells without assuming a mutable palette.
        section.fillBiomesFromNoise((x, y, z, sampler) ->
                        x == qx && y == qy && z == qz ? next : previous.get(x, y, z),
                source.randomState().sampler(), 0, 0, 0);
        chunk.setUnsaved(true);
        biomeDirty = chunk;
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
            try {
                if (biomeDirty != null) source.chunkMap.resendBiomesForChunks(List.of(biomeDirty));
            } finally {
                biomeDirty = null;
                source.removeRegionTicket(TICKET, held, 0, held);
                held = null;
            }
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
        private int activeBiome = Integer.MIN_VALUE;
        private ResourceLocation[] biomePalette;
        private long[] biomeData;
        private int biomeBits;

        DiskChunk(ChunkPos pos, CompoundTag tag, Registry<Biome> biomes) {
            String status = tag.getString("Status");
            if (!status.equals("minecraft:full") && !status.equals("full")) throw notReady(pos);
            require(tag.getInt("DataVersion") == Patch.DATA_VERSION,
                    "区块 " + pos + " 的版本不符。请先在 1.20.1 中打开存档副本并完成该区域升级。");
            require(tag.contains("xPos", Tag.TAG_INT) && tag.contains("zPos", Tag.TAG_INT)
                    && tag.getInt("xPos") == pos.x && tag.getInt("zPos") == pos.z, "区块坐标不一致。");
            sections = tag.getList("sections", Tag.TAG_COMPOUND);
            require(!sections.isEmpty(), "区块不含方块段。");
            // Loading an unregistered cell can cause vanilla to substitute
            // plains. Protect even untouched cells in the same dormant chunk.
            Set<Byte> heights = new HashSet<>();
            for (Tag entry : sections) {
                var section = (CompoundTag) entry;
                require(section.contains("Y", Tag.TAG_BYTE) && heights.add(section.getByte("Y")),
                        "区块 " + pos + " 的区段编号缺失或重复。");
                if (!section.contains("biomes")) continue; // light-only section
                selectBiome(section.getByte("Y"), section.getCompound("biomes"));
                for (var id : biomePalette) {
                    if (!biomes.containsKey(id)) throw new IllegalArgumentException("区块 " + pos
                            + " 含未注册群系 " + id + "。请核对整合包，未加载该区块。");
                }
                for (int i = 0; i < 64; i++) biomeIndex(i);
            }
            for (Tag t : tag.getList("block_entities", Tag.TAG_COMPOUND)) {
                CompoundTag block = (CompoundTag) t;
                entities.add(BlockPos.asLong(block.getInt("x"), block.getInt("y"), block.getInt("z")));
            }
        }

        private CompoundTag sectionData(int section, String field) {
            CompoundTag cells = null;
            for (Tag entry : sections) {
                CompoundTag tag = (CompoundTag) entry;
                if (tag.contains("Y") && tag.getByte("Y") == section) {
                    require(cells == null, "发现重复区段。");
                    cells = tag.getCompound(field);
                }
            }
            require(cells != null, "存档缺少目标区段，请在整合包中加载目标位置。");
            return cells;
        }

        private void select(int section) {
            var cells = sectionData(section, "block_states");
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

        private void selectBiome(int section, CompoundTag cells) {
            ListTag names = cells.getList("palette", Tag.TAG_STRING);
            require(!names.isEmpty() && names.size() <= 64, "群系调色板无效。");
            biomePalette = new ResourceLocation[names.size()];
            for (int i = 0; i < names.size(); i++) biomePalette[i] = States.key(names.getString(i));
            biomeBits = Math.max(1, 32 - Integer.numberOfLeadingZeros(names.size() - 1));
            int count = 64 / biomeBits;
            require(!cells.contains("data") || cells.contains("data", Tag.TAG_LONG_ARRAY), "群系区段数据格式无效。");
            biomeData = cells.getLongArray("data");
            require((names.size() == 1 && biomeData.length == 0) || biomeData.length == (64 + count - 1) / count,
                    "群系区段数据长度无效。");
            activeBiome = section;
        }

        private int biomeIndex(int offset) {
            if (biomeData.length == 0) return 0;
            int per = 64 / biomeBits;
            int n = (int) (biomeData[offset / per] >>> (offset % per * biomeBits)) & ((1 << biomeBits) - 1);
            require(n < biomePalette.length, "群系区段索引无效。");
            return n;
        }

        ResourceLocation biome(BlockPos p) {
            int section = p.getY() >> 4;
            if (activeBiome != section) selectBiome(section, sectionData(section, "biomes"));
            int offset = ((p.getY() & 15) >> 2) * 16 + ((p.getZ() & 15) >> 2) * 4 + ((p.getX() & 15) >> 2);
            return biomePalette[biomeIndex(offset)];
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
