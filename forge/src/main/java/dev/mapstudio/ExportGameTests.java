package dev.mapstudio;

import com.google.gson.JsonObject;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.FallingBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.material.Fluids;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Test-only decoder for JS expectations. Compare with Minecraft's own palettes after loading the exported copy. */
final class ExportGameTests {
    private final GameTestHelper h;
    private final ServerLevel level;
    private final Map<String, BlockState> states = new HashMap<>();
    private final List<BlockPos> sand = new ArrayList<>();
    private final List<BlockPos> water = new ArrayList<>();
    private final Set<BlockPos> dryBoundary = new HashSet<>();
    private final Set<ChunkPos> held = new HashSet<>();
    private long started;

    ExportGameTests(GameTestHelper h) {
        this.h = h;
        level = h.getLevel();
    }

    void checkMetadata(JsonObject fixture) {
        var server = level.getServer();
        var data = server.getWorldData();
        var spawn = fixture.getAsJsonObject("spawn");
        h.assertTrue(data.getLevelName().equals(fixture.get("name").getAsString()), "GameTest did not load the exported level.dat");
        h.assertTrue(level.getChunkSource().getGenerator() instanceof FlatLevelSource, "not the exported flat preset");
        var generator = (FlatLevelSource) level.getChunkSource().getGenerator();
        h.assertTrue(generator.settings().getLayers().size() == fixture.get("ground").getAsInt() + 65,
                "wrong flat generator layer count");
        var position = new BlockPos(spawn.get("x").getAsInt(), spawn.get("y").getAsInt(), spawn.get("z").getAsInt());
        h.assertTrue(level.getSharedSpawnPos().equals(position), "spawn moved from " + position + " to " + level.getSharedSpawnPos());
        h.assertTrue(level.getBlockState(position).isAir() && level.getBlockState(position.above()).isAir()
                && level.getBlockState(position.below()).isFaceSturdy(level, position.below(), Direction.UP), "unsafe spawn " + position);
    }

    void compare(JsonObject result, boolean inspect) throws IOException {
        compare(result, inspect, Path.of("expected.bin"));
    }

    void compare(JsonObject result, boolean inspect, Path reference) throws IOException {
        var modded = new JsonObject();
        try (var in = new DataInputStream(new BufferedInputStream(Files.newInputStream(reference)))) {
            h.assertTrue(in.readInt() == 0x4d435432, "unexpected expectation stream");
            int chunks = in.readInt();
            h.assertTrue(chunks > 0 && chunks <= 8192, "unexpected chunk count");
            for (int i = 0; i < chunks; i++) {
                int cx = in.readInt(), cz = in.readInt();
                var chunk = level.getChunk(cx, cz);
                int count = in.readInt();
                h.assertTrue(count > 0 && count <= 65536, "bad expected palette");
                var palette = new BlockState[count];
                var modNames = new String[count];
                for (int j = 0; j < count; j++) {
                    var name = in.readUTF();
                    palette[j] = states.computeIfAbsent(name, States::parse);
                    if (!name.startsWith("minecraft:")) modNames[j] = name;
                }
                for (int sy = -4; sy < 20; sy++) {
                    var section = chunk.getSection(chunk.getSectionIndex(sy * 16));
                    for (int cursor = 0, end; cursor < 4096; ) {
                        end = cursor + in.readUnsignedShort();
                        h.assertTrue(end > cursor && end <= 4096, "bad expected block run");
                        int code = in.readUnsignedShort();
                        var expected = palette[code];
                        var name = modNames[code];
                        if (name != null) {
                            int prior = modded.has(name) ? modded.get(name).getAsInt() : 0;
                            modded.addProperty(name, prior + end - cursor);
                        }
                        while (cursor < end) {
                            int x = cursor & 15, y = cursor >> 8, z = (cursor >> 4) & 15;
                            var observed = section.getBlockState(x, y, z);
                            if (expected != observed) {
                                h.fail("block " + new BlockPos(cx*16+x, sy*16+y, cz*16+z)
                                        + ": expected " + States.name(expected) + ", found " + States.name(observed));
                            }
                            if (inspect && (observed.is(Blocks.SAND) || observed.is(Blocks.WATER))) {
                                var where = new BlockPos(cx*16+x, sy*16+y, cz*16+z);
                                (observed.is(Blocks.SAND) ? sand : water).add(where);
                            }
                            cursor++;
                        }
                    }
                    var names = new String[in.readUnsignedByte()];
                    for (int j = 0; j < names.length; j++) names[j] = in.readUTF();
                    for (int cell = 0; cell < 64; cell++) {
                        int x = cell & 3, y = cell >> 4, z = (cell >> 2) & 3;
                        String expected = names[in.readUnsignedByte()];
                        String actual = section.getNoiseBiome(x, y, z).unwrapKey().orElseThrow().location().toString();
                        if (!expected.equals(actual)) h.fail("biome quart " + new BlockPos(cx*4+x, sy*4+y, cz*4+z)
                                + ": expected " + expected + ", found " + actual);
                    }
                }
            }
            h.assertTrue(in.read() == -1, "extra expectation bytes");
            result.addProperty("chunks", chunks);
            result.addProperty("blocks", chunks*98304);
            result.addProperty("biomeCells", chunks*1536);
            result.addProperty("mismatches", 0);
            if (modded.size() > 0) result.add("modded", modded);
        }
    }

    private void hold(BlockPos pos) {
        var chunk = new ChunkPos(pos);
        if (held.add(chunk)) level.setChunkForced(chunk.x, chunk.z, true);
    }

    private boolean supported(BlockPos pos) {
        var below = pos.below();
        var floor = level.getBlockState(below);
        return !FallingBlock.isFree(floor) && floor.isFaceSturdy(level, below, Direction.UP);
    }

    void activateWaterAndSand() {
        h.assertTrue(!water.isEmpty() && !sand.isEmpty(), "need water and sand in export");
        for (var pos : water) {
            h.assertTrue(level.getFluidState(pos).isSource(), "expected a water source " + pos);
            hold(pos);
            for (Direction face : Direction.values()) {
                var neighbor = pos.relative(face);
                if (level.getFluidState(neighbor).isEmpty()) dryBoundary.add(neighbor);
            }
        }
        h.assertTrue(!dryBoundary.isEmpty(), "water boundary not found");
        for (var pos : dryBoundary) hold(pos);
        for (var pos : sand) {
            hold(pos);
            h.assertTrue(supported(pos), "sand has no support " + pos);
        }
        for (var pos : water) {
            level.updateNeighborsAt(pos, Blocks.WATER);
            level.scheduleTick(pos, Fluids.WATER, 1);
        }
        for (var pos : sand) {
            level.updateNeighborsAt(pos, Blocks.SAND);
            level.scheduleTick(pos, Blocks.SAND, 1);
        }
        started = level.getGameTime();
    }

    void checkUpdates(JsonObject report) {
        long elapsed = level.getGameTime() - started;
        h.assertTrue(elapsed >= 200, "expected at least 200 server ticks");
        for (var pos : dryBoundary) {
            h.assertTrue(level.getFluidState(pos).isEmpty(), "water escaped to " + pos);
        }
        for (var pos : water) {
            h.assertTrue(!level.getFluidTicks().hasScheduledTick(pos, Fluids.WATER), "water tick did not run " + pos);
            h.assertTrue(level.getFluidState(pos).isSource(), "lost a water source " + pos);
        }
        for (var pos : sand) {
            h.assertTrue(!level.getBlockTicks().hasScheduledTick(pos, Blocks.SAND), "sand tick did not run " + pos);
            h.assertTrue(level.getBlockState(pos).is(Blocks.SAND) && supported(pos), "collapsed sand " + pos);
        }
        for (var chunk : held) level.setChunkForced(chunk.x, chunk.z, false);
        report.addProperty("waterSources", water.size());
        report.addProperty("dryBoundary", dryBoundary.size());
        report.addProperty("outsideWater", 0);
        report.addProperty("sandBlocks", sand.size());
        report.addProperty("unsupportedSand", 0);
        report.addProperty("elapsedGameTicks", elapsed);
    }
}
