package dev.mapstudio;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.stream.JsonReader;
import com.mojang.serialization.Lifecycle;
import net.minecraft.Util;
import net.minecraft.core.BlockPos;
import net.minecraft.core.MappedRegistry;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.NbtOps;
import net.minecraft.resources.RegistryOps;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.progress.ChunkProgressListener;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkStatus;
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.storage.LevelStorageSource;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.gametest.GameTestHolder;
import net.minecraftforge.gametest.PrefixGameTestTemplate;
import net.minecraftforge.registries.ForgeRegistries;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;

/** A QA-only mod. The host GameTest world and the MCP-exported save are separate levels. */
@Mod("mapstudioworldqa")
@GameTestHolder("mapstudioworldqa")
@PrefixGameTestTemplate(false)
public class NewWorldGameTests {
    private static final ChunkProgressListener progress = new ChunkProgressListener() {
        @Override public void updateSpawnPos(ChunkPos pos) {}
        @Override public void onStatusChange(ChunkPos pos, ChunkStatus status) {}
        @Override public void start() {}
        @Override public void stop() {}
    };
    private static final Heightmap.Types[] heights = {Heightmap.Types.WORLD_SURFACE, Heightmap.Types.OCEAN_FLOOR,
            Heightmap.Types.MOTION_BLOCKING, Heightmap.Types.MOTION_BLOCKING_NO_LEAVES};

    private static int mask(BlockState state) {
        int bits = 0;
        for (int i = 0; i < heights.length; i++) if (heights[i].isOpaque().test(state)) bits |= 1 << i;
        return bits;
    }

    private static void output(String path, JsonObject result) throws IOException {
        Files.writeString(Path.of(path), new GsonBuilder().disableHtmlEscaping().setPrettyPrinting().create().toJson(result));
    }

    // Source data for testing the independent writer's four heightmap predicates.
    private static void inspectHeightPredicates() throws IOException {
        var defaults = new JsonObject();
        var variants = new JsonObject();
        var noMotion = new JsonArray();
        var motionVariants = new JsonObject();
        for (var block : ForgeRegistries.BLOCKS) {
            var id = ForgeRegistries.BLOCKS.getKey(block);
            BlockState base = block.defaultBlockState();
            if (id == null || !id.getNamespace().equals("minecraft") || base.hasBlockEntity()) continue;
            if (!base.blocksMotion()) noMotion.add(id.toString());
            int bits = mask(base);
            defaults.addProperty(id.toString(), bits);
            for (var state : block.getStateDefinition().getPossibleStates()) {
                if (state.blocksMotion() != base.blocksMotion()) motionVariants.addProperty(States.name(state), state.blocksMotion());
                int actual = mask(state);
                if (actual != bits) variants.addProperty(States.name(state), actual);
            }
        }
        var report = new JsonObject();
        report.add("nonBlocking", noMotion);
        report.add("motionVariants", motionVariants);
        report.add("defaultMasks", defaults);
        report.add("variantMasks", variants);
        output("height-predicates.json", report);
    }

    private static void flat(GameTestHelper h, ServerLevel level, int x, int z, int y) {
        var p = new BlockPos(x, y, z);
        h.assertTrue(level.getBlockState(p).is(Blocks.GRASS_BLOCK), "missing grass " + p);
        h.assertTrue(level.getBlockState(p.above()).isAir(), "blocked at " + p.above());
        h.assertTrue(level.getBlockState(p.below()).is(Blocks.DIRT), "missing soil " + p);
        h.assertTrue(level.getBlockState(new BlockPos(x, -64, z)).is(Blocks.BEDROCK), "missing bedrock " + p);
        h.assertTrue(level.getBlockState(p.below(4)).is(Blocks.STONE), "missing stone " + p);
        for (var type : heights)
            h.assertTrue(level.getHeight(type, x, z) == y+1, "wrong " + type + " height " + p);
    }

    private static void checkMaps(GameTestHelper h, ServerLevel level, long id) {
        var cp = new ChunkPos(id);
        var chunk = level.getChunk(cp.x, cp.z);
        var p = new BlockPos.MutableBlockPos();
        for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
            int remaining = 15;
            for (int y = 319; y >= -64 && remaining != 0; y--) {
                p.set(cp.getMinBlockX()+x,y,cp.getMinBlockZ()+z);
                var state = chunk.getBlockState(p);
                if (state.isAir()) continue;
                for (int i = 0; i < heights.length; i++) {
                    if ((remaining & (1 << i)) == 0 || !heights[i].isOpaque().test(state)) continue;
                    int actual = chunk.getHeight(heights[i],x,z);
                    if (actual != y) h.fail("height map " + heights[i] + " at " + p + " got " + actual);
                    remaining &= ~(1 << i);
                }
            }
            h.assertTrue(remaining == 0, "incomplete column");
        }
    }

    @GameTest(template = "empty", timeoutTicks = 2400)
    public static void generatedFlatWorld(GameTestHelper h) throws Exception {
        var server = h.getLevel().getServer();
        var host = Path.of("").toRealPath();
        h.assertTrue(host.endsWith(Path.of("verification", "new-world", "host")), "unexpected test directory");
        inspectHeightPredicates();
        var input = JsonParser.parseString(Files.readString(host.resolve("fixture.json"))).getAsJsonObject();
        var root = host.getParent().resolve("saves").toRealPath();
        String folder = input.get("folder").getAsString();
        h.assertTrue(folder.startsWith("MapStudio-") && Path.of(folder).getNameCount() == 1
                && root.resolve(folder).toRealPath().getParent().equals(root), "unexpected save path");
        Patch packet;
        try (var reader = new JsonReader(Files.newBufferedReader(host.resolve("patch.json")))) {
            packet = Patch.read(reader, false);
        }
        var palette = packet.palette().stream().map(States::parse).toArray(BlockState[]::new);
        var report = new JsonObject();
        int ground = input.get("ground").getAsInt();
        var at = input.getAsJsonObject("spawn");
        var spawn = new BlockPos(at.get("x").getAsInt(),at.get("y").getAsInt(),at.get("z").getAsInt());

        // Load the save as the vanilla world selector and server would. GameTestServer
        // has its own flat preset. Its generator must never be used for this check.
        var storage = LevelStorageSource.createDefault(root);
        try (var save = storage.validateAndCreateAccess(folder)) {
            var summary = save.getSummary();
            h.assertTrue(summary != null && summary.isCompatible() && !summary.requiresManualConversion(),
                    "world not recognized by Minecraft 1.20.1");
            h.assertTrue(summary.getLevelName().equals(input.get("name").getAsString()), "world name mismatch");
            var registries = server.registries().getAccessForLoading(RegistryLayer.DIMENSIONS);
            var ops = RegistryOps.create(NbtOps.INSTANCE, registries);
            var definitions = new MappedRegistry<LevelStem>(Registries.LEVEL_STEM, Lifecycle.stable()).freeze();
            var result = save.getDataTag(ops, save.getDataConfiguration(), definitions, registries.allRegistriesLifecycle());
            h.assertTrue(result != null, "could not decode level.dat");
            var data = result.getFirst();
            report.addProperty("summaryMode",summary.getSettings().gameType().getId());
            report.addProperty("decodedMode",data.getGameType().getId());
            report.addProperty("hostMode",server.getWorldData().getGameType().getId());
            h.assertTrue(summary.getSettings().gameType() == GameType.CREATIVE
                    && data.getGameType() == GameType.CREATIVE, "initial creative mode missing");
            var dims = result.getSecond().dimensions();
            var stem = dims.getOrThrow(LevelStem.OVERWORLD);
            h.assertTrue(dims.get(LevelStem.NETHER) != null && dims.get(LevelStem.END) != null, "missing dimensions");
            h.assertTrue(data.isFlatWorld() && stem.generator() instanceof FlatLevelSource, "not the encoded flat preset");
            int count = ((FlatLevelSource)stem.generator()).settings().getLayers().size();
            h.assertTrue(count == ground + 65, "wrong generator layer count " + count);
            h.assertTrue(data.worldGenOptions().seed() == 68425L, "wrong seed");
            h.assertTrue(data.overworldData().getXSpawn() == spawn.getX() && data.overworldData().getYSpawn() == spawn.getY()
                    && data.overworldData().getZSpawn() == spawn.getZ(), "wrong spawn position");
            report.addProperty("worldName",summary.getLevelName());
            report.addProperty("flatLayers",count);
            report.addProperty("seed",data.worldGenOptions().seed());
            report.add("spawn",at);
            report.addProperty("dimensions",dims.size());
            System.out.println("MapStudio world metadata verified " + report);

            var layers = server.registries().replaceFrom(RegistryLayer.DIMENSIONS,result.getSecond().dimensionsRegistryAccess());
            try (var level = new ServerLevel(server, Util.backgroundExecutor(), save, data.overworldData(),
                    Level.OVERWORLD, stem, progress, data.isDebugWorld(),
                    BiomeManager.obfuscateSeed(data.worldGenOptions().seed()), List.of(), true, null)) {
                report.addProperty("serverMode",data.getGameType().getId());
                var touched = new HashSet<Long>();
                for (var cell : packet.rows()) {
                    var p = new BlockPos(cell.x(), cell.y(), cell.z());
                    var state = level.getBlockState(p);
                    touched.add(ChunkPos.asLong(cell.chunkX(),cell.chunkZ()));
                    if (state != palette[cell.next()]) h.fail("mismatch " + p + " " + States.name(state)
                            + " vs " + States.name(palette[cell.next()]));
                }
                h.assertTrue(level.getBlockState(spawn).isAir() && level.getBlockState(spawn.above()).isAir()
                        && level.getBlockState(spawn.below()).blocksMotion(), "unsafe spawn");
                report.addProperty("designPositions",packet.rows().length);
                report.addProperty("designChunks",touched.size());
                for (long id : touched) checkMaps(h,level,id);
                report.addProperty("checkedHeightValues",touched.size()*256*4);
                int generated = 0;
                for (var target : input.getAsJsonArray("outside")) {
                    int x = target.getAsJsonArray().get(0).getAsInt(), z = target.getAsJsonArray().get(1).getAsInt();
                    h.assertTrue(!touched.contains(ChunkPos.asLong(x >> 4, z >> 4)), "probe in an exported chunk");
                    flat(h, level, x, z, ground);
                    generated++;
                }
                report.addProperty("outsideChecks",generated);
                report.addProperty("ground",ground);
                level.save(null, true, false);
                save.saveDataTag(layers.compositeAccess(), data);
            }
        }
        output("runtime.json",report);
        h.succeed();
    }
}
