package dev.mapstudio;

import com.google.gson.JsonParser;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonWriter;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.RotatedPillarBlock;
import net.minecraft.world.level.block.state.BlockBehaviour;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.gametest.GameTestHolder;
import net.minecraftforge.gametest.PrefixGameTestTemplate;
import net.minecraftforge.registries.ForgeRegistries;
import net.minecraftforge.registries.RegisterEvent;

import java.io.IOException;
import java.io.StringReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.function.Consumer;

/** Local headless Forge integration fixtures. Excluded from the distributed JAR by build.gradle. */
@GameTestHolder(MapStudio.ID)
@PrefixGameTestTemplate(false)
@Mod.EventBusSubscriber(modid = MapStudio.ID, bus = Mod.EventBusSubscriber.Bus.MOD)
public final class StudioGameTests {
    private static final String DIM = "minecraft:overworld";
    private static final String AIR = "minecraft:air";
    private static final String STONE = "minecraft:stone";
    private static final String BRICK = "minecraft:bricks";
    private static final String BEAM = "mapstudio:fixture_beam";
    private static final List<String> BASIC = List.of(AIR, STONE, BRICK, "minecraft:chest");
    private static final String HEADER = "{\"format\":\"mc-map-patch-1\",\"dimension\":\"minecraft:overworld\","
            + "\"palette\":[\"minecraft:air\",\"minecraft:stone\"],\"changes\":";

    @SubscribeEvent
    public static void registerFixture(RegisterEvent event) {
        event.register(ForgeRegistries.Keys.BLOCKS, States.key(BEAM),
                () -> new RotatedPillarBlock(BlockBehaviour.Properties.of().strength(1)));
    }

    private static CommandSourceStack source(GameTestHelper h) {
        return h.getLevel().getServer().createCommandSourceStack().withLevel(h.getLevel()).withSuppressedOutput();
    }

    private static Patch.Row row(BlockPos p, int next, int previous) {
        return new Patch.Row(p.getX(), p.getY(), p.getZ(), next, previous);
    }

    private static String place(GameTestHelper h, Patch patch) {
        try {
            String name = "test-" + PatchFiles.newId();
            Path dir = PatchFiles.forServer(h.getLevel().getServer()).inbox();
            try (JsonWriter out = new JsonWriter(Files.newBufferedWriter(dir.resolve(name + ".json")))) {
                patch.write(out);
            }
            return name;
        } catch (IOException failure) {
            throw new AssertionError(failure);
        }
    }

    private static void check(GameTestHelper h, boolean ok, String message) {
        h.assertTrue(ok, message);
    }

    private static void run(GameTestHelper h, PatchJob job, boolean success, Consumer<PatchJob> cb) {
        job.step();
        if (job.done()) {
            check(h, job.success() == success, "expected " + success + ", got " + job.result());
            cb.accept(job);
        } else {
            h.runAfterDelay(1, () -> run(h, job, success, cb));
        }
    }

    private static void rejected(GameTestHelper h, Runnable test) {
        try { test.run(); }
        catch (IllegalArgumentException expected) { return; }
        h.fail("expected invalid input to be refused");
    }

    private static Patch parse(String json) {
        try { return Patch.read(new JsonReader(new StringReader(json)), false); }
        catch (IOException | IllegalStateException e) { throw new IllegalArgumentException(e); }
    }

    @GameTest(template = "empty", batch = "contract")
    public static void strictSchema(GameTestHelper h) {
        Patch p = parse(HEADER + "[[20,0,10,1,0],[-1,-64,-2,1,-1]],\"meta\":{\"ok\":true}}");
        check(h, p.rows()[0].chunkX() == -1 && p.rows()[0].chunkZ() == -1, "negative chunk coordinates");
        for (String body : List.of("[]", "[[1,1,1,1,1],[1,1,1,1,0]]", "[[1,1,1,3,-1]]", "[[1,2,3,-1,1]]",
                "[[0,10000,0,1,-1]]", "[[1,1,1,0,-2]]", "[[0,0,0,0,\"0\"]]", "[[0,0,0,0.1,0]]",
                "[[0,0,0,1]]", "[[0,0,0,0,0,0]]", "[[0,0,0,1,0]],\"commands\":[\"ignored\"]",
                "[[0,0,0,1,0]],\"dimension\":\"minecraft:overworld\"", "[[0,0,0,1,0]],\"dataVersion\":3960")) {
            rejected(h, () -> parse(HEADER + body + "}"));
        }
        for (String name : List.of("..", "./abc", "dir/file", "test.json", "CATALOG", "con", "NUL", "a".repeat(65)))
            rejected(h, () -> PatchFiles.checked(name));
        for (String state : List.of("stone", "minecraft:no_such_block", "minecraft:stone[]",
                "minecraft:stone[facing=down]", "minecraft:oak_stairs[facing=east,facing=west]",
                "minecraft:oak_stairs[facing=up]", "minecraft:oak_stairs[facing=east,]"))
            rejected(h, () -> States.parse(state));
        BlockState stair = States.parse("minecraft:oak_stairs[waterlogged=true,facing=east,half=top]");
        check(h, States.parse(States.name(stair)) == stair, "state property round trip");
        var header = HEADER.replace(Patch.FORMAT, Patch.BIOME_FORMAT)
                + "[[0,0,0,1,0]],\"biomePalette\":[\"minecraft:river\",\"minecraft:plains\"],\"biomeChanges\":";
        var v2 = parse(header + "[[0,0,0,1,0],[-1,-1,-1,1,0]]}");
        check(h, v2.rows().length == 3 && v2.rows()[0].biome() && v2.rows()[0].x() == -4
                && v2.rows()[0].y() == -4 && !v2.rows()[1].biome() && v2.rows()[2].biome(),
                "mixed cell sort order / negative quart conversion");
        for (String body : List.of("[]", "[[0,0,0,0,0],[0,0,0,1,1]]", "[[0,0,0,0,-1]]",
                "[[0,0,0,-1,1]]", "[[0,0,0,2,0]]", "[[0,0,0,0,2]]", "[[0,-513,0,0,1]]",
                "[[0,512,0,0,1]]", "[[7499996,0,0,0,1]]", "[[0,0,-7499996,0,1]]",
                "[[1073741824,0,0,0,1]]", "[[0.1,0,0,0,1]]", "[[0,0,0,1,1]],\"biomePalette\":[]")) {
            rejected(h, () -> parse(header + body + "}"));
        }
        rejected(h, () -> parse(header.replace(Patch.BIOME_FORMAT, Patch.FORMAT) + "[[0,0,0,1,0]]}"));
        rejected(h, () -> parse(HEADER.replace(Patch.FORMAT, Patch.BIOME_FORMAT) + "[[0,0,0,1,0]]}"));
        h.succeed();
    }

    @GameTest(template = "empty", batch = "contract")
    public static void normalizedStates(GameTestHelper h) {
        for (String[] sample : new String[][] {
                {"grass_block", "grass_block[snowy=false]", "grass_block[snowy=true]"},
                {"water", "water[level=0]", "water[level=2]"},
                {"oak_stairs[facing=east]", "oak_stairs[waterlogged=false,shape=straight,half=bottom,facing=east]",
                        "oak_stairs[facing=east,shape=outer_left]"},
                {"oak_door[half=upper]", "oak_door[open=false,facing=north,half=upper,powered=false,hinge=left]",
                        "oak_door[half=upper,open=true]"},
                {"air", "air", "cave_air"},
                {"air", "air", "void_air"}
        }) {
            var implicit = States.parse("minecraft:" + sample[0]);
            check(h, implicit == States.parse("minecraft:" + sample[1]), "default property mismatch " + sample[0]);
            check(h, implicit != States.parse("minecraft:" + sample[2]), "implicit property acting as wildcard");
        }
        h.succeed();
    }

    @GameTest(template = "empty", batch = "contract")
    public static void paddedSectionRead(GameTestHelper h) {
        ChunkPos key = new ChunkPos(-1, -1);
        CompoundTag root = new CompoundTag();
        root.putString("Status", "minecraft:full");
        root.putInt("DataVersion", 3465);
        root.putInt("xPos", -1);
        root.putInt("zPos", -1);
        ListTag sections = new ListTag(), palette = new ListTag();
        CompoundTag section = new CompoundTag(), states = new CompoundTag();
        section.putByte("Y", (byte) -4);
        for (int i = 0; i < 17; i++) {
            CompoundTag cell = new CompoundTag();
            cell.putString("Name", i == 16 ? STONE : AIR);
            palette.add(cell);
        }
        states.put("palette", palette);
        BlockPos target = new BlockPos(-1, -60, -1);
        int index = 4 * 256 + 15 * 16 + 15;
        long[] packed = new long[(4096 + 11) / 12];
        packed[index / 12] = 16L << ((index % 12) * 5);
        states.putLongArray("data", packed);
        section.put("block_states", states);
        sections.add(section);
        root.put("sections", sections);
        var registry = h.getLevel().registryAccess().registryOrThrow(Registries.BIOME);
        var read = new ChunkAccess.DiskChunk(key, root, registry);
        check(h, read.sample(target).state().is(Blocks.STONE), "5-bit index at negative coordinates");
        check(h, read.sample(target.west()).state().isAir(), "not shifting adjacent values");
        rejected(h, () -> read.biome(target));
        var names = registry.keySet().stream().sorted().toList();
        CompoundTag biome = new CompoundTag();
        section.put("biomes", biome);
        for (int size : new int[]{1, 2, 3, 4, 5, 9, 17, 33, 64}) {
            ListTag ids = new ListTag();
            for (int i = 0; i < size; i++) ids.add(StringTag.valueOf(names.get(i).toString()));
            biome.put("palette", ids);
            int width = Math.max(1, 32 - Integer.numberOfLeadingZeros(size - 1)), per = 64 / width;
            if (size > 1) {
                long[] words = new long[(64 + per - 1) / per];
                for (int i = 0; i < 64; i++) words[i / per] |= ((long) (i % size)) << ((i % per) * width);
                biome.putLongArray("data", words);
            }
            var sample = new ChunkAccess.DiskChunk(key, root, registry);
            for (int i = 0; i < 64; i++) {
                var p = new BlockPos(-13 + 4*(i & 3), -61 + 4*(i >> 4), -13 + 4*((i >> 2) & 3));
                check(h, sample.biome(p).equals(names.get(i % size)), "wrong " + width + "-bit biome at " + p);
            }
        }
        biome.putLongArray("data", new long[1]);
        rejected(h, () -> new ChunkAccess.DiskChunk(key, root, registry));
        ListTag three = new ListTag();
        for (String id : List.of("minecraft:river", "minecraft:plains", "minecraft:desert"))
            three.add(StringTag.valueOf(id));
        biome.put("palette", three);
        biome.putLongArray("data", new long[]{0, 3L << 62});
        rejected(h, () -> new ChunkAccess.DiskChunk(key, root, registry));
        biome.putLongArray("data", new long[]{0, 0});
        three.set(2, StringTag.valueOf("test:unregistered"));
        rejected(h, () -> new ChunkAccess.DiskChunk(key, root, registry));
        section.remove("biomes");
        root.putString("Status", "minecraft:biomes");
        rejected(h, () -> new ChunkAccess.DiskChunk(key, root, registry));
        h.succeed();
    }

    @GameTest(template = "empty", batch = "commands", timeoutTicks = 500)
    public static void catalogViaDispatcher(GameTestHelper h) throws Exception {
        var source = source(h);
        var srv = source.getServer();
        var commands = srv.getCommands().getDispatcher();
        var files = PatchFiles.forServer(srv);
        Path file = files.inbox().resolve("catalog.json");
        // Exercise replacement even on the first run in an empty test world.
        if (Files.notExists(file)) {
            files.writeCatalog(out -> out.beginObject().name("fixture").value(true).endObject());
        }
        byte[] snapshot = Files.readAllBytes(file);
        try {
            files.writeCatalog(out -> {
                out.beginObject().name("fixture").value(false).endObject();
                throw new IOException("simulated write failure");
            });
            h.fail("failed catalog write must propagate");
        } catch (IOException expected) {
            check(h, "simulated write failure".equals(expected.getMessage()), "unexpected write failure");
            check(h, java.util.Arrays.equals(snapshot, Files.readAllBytes(file)), "old catalog must survive");
        }
        long old = Files.exists(file) ? Files.getLastModifiedTime(file).toMillis() : -1;
        check(h, MapStudio.authorized(source), "server console must have access");
        check(h, !MapStudio.authorized(source.withPermission(2)), "permission level 2 is insufficient");
        check(h, !MapStudio.authorized(source.withSource(net.minecraft.commands.CommandSource.NULL)),
                "anonymous command source must be rejected");
        check(h, commands.execute("mapstudio catalog", source) == 1, "catalog command registered");
        check(h, commands.execute("mapstudio status", source) == 1, "status command registered");
        check(h, commands.execute("mapstudio catalog", source) == 0, "parallel command denied");
        h.succeedWhen(() -> {
            try {
                check(h, Files.exists(file) && Files.getLastModifiedTime(file).toMillis() > old, "awaiting catalog");
                var root = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
                check(h, "mc-map-catalog-1".equals(root.get("format").getAsString()), "catalog schema");
                check(h, root.getAsJsonArray("biomes").asList().stream()
                        .anyMatch(v -> "minecraft:river".equals(v.getAsString())), "missing river biome");
                var list = root.getAsJsonArray("blocks");
                check(h, list.size() > 500, "catalog contains registered blocks");
                int found = 0;
                for (var item : list) {
                    var b = item.getAsJsonObject();
                    var id = b.get("id").getAsString();
                    if (id.equals("minecraft:chest") && b.get("blockEntity").getAsBoolean()) found++;
                    if (id.equals("minecraft:oak_stairs") && b.getAsJsonObject("properties").get("facing").isJsonArray()) found++;
                    if (id.equals(BEAM) && b.getAsJsonObject("properties").getAsJsonArray("axis").size() == 3
                            && (BEAM + "[axis=y]").equals(b.get("defaultState").getAsString())) {
                        var physics = b.getAsJsonObject("physics");
                        for (String axis : List.of("x", "y", "z")) {
                            var props = physics.getAsJsonObject(BEAM + "[axis=" + axis + "]");
                            check(h, props.get("support").getAsBoolean() && props.get("paintable").getAsBoolean()
                                    && !props.get("walkThrough").getAsBoolean(), "beam physics " + axis);
                        }
                        found++;
                    }
                    check(h, States.name(States.parse(b.get("defaultState").getAsString()))
                            .equals(b.get("defaultState").getAsString()), id + " catalog round trip");
                }
                check(h, found == 3, "catalog missing chest, stairs or mod block");
            } catch (IOException e) { h.fail(e.toString()); }
        });
    }

    @GameTest(template = "empty", batch = "custom", timeoutTicks = 500)
    public static void modBlockViaDispatcher(GameTestHelper h) throws Exception {
        var src = source(h);
        var position = new BlockPos(9, 130, 10);
        h.getLevel().setBlock(position, Blocks.AIR.defaultBlockState(), 2);
        String oriented = BEAM + "[axis=x]";
        var name = place(h, new Patch(DIM, List.of(AIR, oriented), new Patch.Row[]{row(position, 1, 0)}));
        var dispatcher = src.getServer().getCommands().getDispatcher();
        check(h, dispatcher.execute("mapstudio apply " + name, src) == 1, "apply command missing");
        h.succeedWhen(() -> check(h, h.getLevel().getBlockState(position) == States.parse(oriented),
                "command did not place non-vanilla block with its custom property"));
    }

    @GameTest(template = "empty", batch = "apply", timeoutTicks = 500)
    public static void realPatchRoundTrip(GameTestHelper h) {
        ServerLevel level = h.getLevel();
        var src = source(h);
        BlockPos floor = h.absolutePos(new BlockPos(0, 12, 0));
        for (int n = 0; n <= 3; n++) level.setBlock(floor.above(n), Blocks.AIR.defaultBlockState(), 2);
        List<String> palette = List.of(AIR, STONE, "minecraft:oak_door[half=lower,facing=east]",
                "minecraft:oak_door[half=upper,facing=east]");
        String packet = place(h, new Patch(DIM, palette, new Patch.Row[]{
                row(floor.above(2), 3, 0), row(floor.above(), 2, 0), row(floor, 1, 0)}));
        run(h, new PatchJob(src, packet, false, false, false), true, checked -> {
            check(h, level.getBlockState(floor).isAir(), "check changed the world");
            run(h, new PatchJob(src, packet, false, true, false), true, job -> {
                check(h, job.modified() == 3 && job.journal() != null, "did not write three positions");
                for (int i = 0; i < 3; i++) check(h, States.parse(palette.get(i + 1)) == level.getBlockState(floor.above(i)),
                        "wrong state " + i);
                run(h, new PatchJob(src, packet, false, true, false), true, repeated -> {
                    check(h, repeated.modified() == 0 && repeated.journal() == null, "repeat must be idempotent");
                    run(h, new PatchJob(src, job.journal(), true, false, false), true, preview -> {
                        check(h, level.getBlockState(floor).is(Blocks.STONE), "undo preview modified world");
                        run(h, new PatchJob(src, job.journal(), true, true, true), true, undone -> {
                            for (int i = 0; i < 3; i++) check(h, level.getBlockState(floor.above(i)).isAir(), "undo failed");
                            check(h, undone.modified() == 3, "missing rollback");
                            h.succeed();
                        });
                    });
                });
            });
        });
    }

    @GameTest(template = "empty", batch = "apply", timeoutTicks = 500)
    public static void guardExistingWorld(GameTestHelper h) {
        var source = source(h);
        var level = h.getLevel();
        BlockPos base = h.absolutePos(new BlockPos(0, 30, 0));
        level.setBlock(base, Blocks.AIR.defaultBlockState(), 2);
        level.setBlock(base.above(), Blocks.STONE.defaultBlockState(), 2);
        String conflict = place(h, new Patch(DIM, BASIC, new Patch.Row[]{row(base, 1, 0), row(base.above(), 2, 0)}));
        run(h, new PatchJob(source, conflict, false, true, true), false, report -> {
            check(h, report.modified() == 0 && level.getBlockState(base).isAir(), "partial write during conflict");
            String noExpected = place(h, new Patch(DIM, BASIC, new Patch.Row[]{row(base.above(), 2, -1)}));
            run(h, new PatchJob(source, noExpected, false, true, false), false, blocked -> {
                check(h, level.getBlockState(base.above()).is(Blocks.STONE), "unconfirmed unbased overwrite");
                run(h, new PatchJob(source, noExpected, false, true, true), true, placed -> {
                    check(h, level.getBlockState(base.above()).is(Blocks.BRICKS), "confirmed write failed");
                    level.setBlock(base.above(), Blocks.GLASS.defaultBlockState(), 2);
                    run(h, new PatchJob(source, placed.journal(), true, true, true), false, patch -> {
                        check(h, level.getBlockState(base.above()).is(Blocks.GLASS), "undo erased an in-game edit");
                        h.succeed();
                    });
                });
            });
        });
    }

    @GameTest(template = "empty", batch = "apply", timeoutTicks = 500)
    public static void preserveEntities(GameTestHelper h) {
        var source = source(h);
        var level = h.getLevel();
        var base = h.absolutePos(new BlockPos(0, 40, 0));
        level.setBlock(base, Blocks.CHEST.defaultBlockState(), 2);
        level.setBlock(base.above(), Blocks.AIR.defaultBlockState(), 2);
        var saved = level.getBlockEntity(base);
        String packet = place(h, new Patch(DIM, BASIC, new Patch.Row[]{row(base, 0, 3)}));
        String create = place(h, new Patch(DIM, BASIC, new Patch.Row[]{row(base.above(), 3, 0)}));
        run(h, new PatchJob(source, packet, false, true, true), false, ignored ->
                run(h, new PatchJob(source, create, false, true, true), false, ignored2 -> {
                    check(h, saved != null && level.getBlockEntity(base) == saved, "chest was replaced");
                    check(h, level.getBlockState(base.above()).isAir(), "chest was created without support");
                    h.succeed();
                }));
    }

    @GameTest(template = "empty", batch = "interrupt", timeoutTicks = 500)
    public static void conflictAfterCheck(GameTestHelper h) {
        var pos = h.absolutePos(new BlockPos(0, 20, 0));
        h.getLevel().setBlock(pos, Blocks.AIR.defaultBlockState(), 2);
        String name = place(h, new Patch(DIM, BASIC, new Patch.Row[]{row(pos, 1, 0)}));
        interrupted(h, new PatchJob(source(h), name, false, true, false), pos);
    }

    private static void interrupted(GameTestHelper h, PatchJob job, BlockPos pos) {
        job.step();
        if (job.done()) {
            check(h, !job.success() && job.modified() == 0 && h.getLevel().getBlockState(pos).is(Blocks.BRICKS),
                    "failed to re-check live value before write");
            h.succeed();
            return;
        }
        if (job.phase() == PatchJob.Phase.PLACE) h.getLevel().setBlock(pos, Blocks.BRICKS.defaultBlockState(), 2);
        h.runAfterDelay(1, () -> interrupted(h, job, pos));
    }

    @GameTest(template = "empty", batch = "interrupt", timeoutTicks = 600)
    public static void cancelAndRecover(GameTestHelper h) {
        // Keep the fixture below the district used for post-restart verification.
        var pos = h.absolutePos(new BlockPos(0, 15, 0));
        Patch.Row[] rows = new Patch.Row[320];
        for (int i = 0; i < rows.length; i++) {
            var block = pos.offset(0, i / 4, i % 4);
            h.getLevel().setBlock(block, Blocks.AIR.defaultBlockState(), 2);
            rows[i] = row(block, 1, 0);
        }
        String name = place(h, new Patch(DIM, BASIC, rows));
        cancelPart(h, new PatchJob(source(h), name, false, true, false), pos);
    }

    private static void cancelPart(GameTestHelper h, PatchJob job, BlockPos pos) {
        job.step();
        if (job.modified() == 0 && !job.done()) {
            h.runAfterDelay(1, () -> cancelPart(h, job, pos));
            return;
        }
        int modified = job.modified();
        check(h, !job.done(), "expected to be in progress before cancellation: " + job.result());
        check(h, modified > 0 && modified <= 256, "one tick must not exceed 256 writes");
        job.finish(false, "cancel for recovery test");
        run(h, new PatchJob(source(h), job.journal(), true, true, true), true, undo -> {
            check(h, undo.modified() == modified, "wrong durable prefix on undo");
            for (int i = 0; i < 320; i++)
                check(h, h.getLevel().getBlockState(pos.offset(0, i / 4, i % 4)).isAir(), "rollback missing");
            h.succeed();
        });
    }

    @GameTest(template = "empty", batch = "engine", timeoutTicks = 1200)
    public static void generatedDistrict(GameTestHelper h) throws Exception {
        var source = source(h);
        var files = PatchFiles.forServer(source.getServer());
        String name = "gametest-town";
        var sample = files.load(name, false);
        int nonAir = 0;
        for (var cell : sample.rows()) {
            var p = new BlockPos(cell.x(), cell.y(), cell.z());
            check(h, p.getY() >= 90 && p.getY() < 150 && Math.abs(p.getX()) < 96
                    && Math.abs(p.getZ()) < 96, "unexpected test coordinates");
            if (cell.next() != 0) nonAir++;
            h.getLevel().setBlock(p, Blocks.AIR.defaultBlockState(), 2 | 16);
        }
        final int placed = nonAir;
        run(h, new PatchJob(source, name, false, false, false), true, preview ->
                run(h, new PatchJob(source, name, false, true, false), true, completed -> {
                    check(h, completed.modified() == placed && placed > 4096,
                            "wrong number of generated cells " + completed.modified());
                    check(h, completed.tick > placed / 256, "container exceeded per-tick budget");
                    try {
                        int count = files.readCheckpoint(completed.journal(), placed);
                        check(h, count == placed, "recovery did not cover all written blocks");
                    } catch (IOException failure) { h.fail(failure.toString()); }
                    h.runAfterDelay(8, () -> {
                        BlockState[] palette = sample.palette().stream().map(States::parse).toArray(BlockState[]::new);
                        for (var cell : sample.rows()) {
                            var p = new BlockPos(cell.x(), cell.y(), cell.z());
                            check(h, h.getLevel().getBlockState(p) == palette[cell.next()],
                                    "changed during ticks " + p);
                        }
                        h.succeed();
                    });
                }));
    }

    @GameTest(template = "empty", batch = "selection", timeoutTicks = 300)
    public static void refuseUnexploredRegion(GameTestHelper h) {
        var where = new BlockPos(64000, 75, -64000);
        var level = h.getLevel();
        Path area = PatchFiles.forServer(level.getServer()).worldRoot().resolve("region/r.125.-125.mca");
        String packet = place(h, new Patch(DIM, BASIC, new Patch.Row[]{row(where, 1, -1)}));
        check(h, !Files.exists(area), "isolated world expected");
        run(h, new PatchJob(source(h), packet, false, true, true), false, job -> {
            check(h, job.modified() == 0 && !Files.exists(area), "must not generate unknown regions even with confirm");
            h.succeed();
        });
    }

    @GameTest(template = "empty", batch = "dormant", timeoutTicks = 1200)
    public static void nonResidentChunk(GameTestHelper h) {
        // Generate three remote QA chunks independently and wait for them to unload.
        var where = new BlockPos(-337, 81, 322);
        var level = h.getLevel();
        var chunks = level.getChunkSource();
        for (int i = 0; i < 3; i++) {
            var target = where.east(i * 16);
            level.getChunkAt(target);
            level.setBlock(target, Blocks.STONE.defaultBlockState(), 2);
        }
        chunks.save(true);
        h.runAfterDelay(12, () -> waitDormant(h, where));
    }

    private static void waitDormant(GameTestHelper h, BlockPos where) {
        var level = h.getLevel();
        var chunks = level.getChunkSource();
        var rows = new Patch.Row[3];
        for (int i = 0; i < rows.length; i++) {
            var target = where.east(i * 16);
            if (chunks.getChunkNow(target.getX() >> 4, target.getZ() >> 4) != null) {
                h.runAfterDelay(8, () -> waitDormant(h, where));
                return;
            }
            rows[i] = row(target, 2, 1);
        }
        String packet = place(h, new Patch(DIM, BASIC, rows));
        run(h, new PatchJob(source(h), packet, false, false, false), true, preview -> {
            for (var row : rows) check(h, chunks.getChunkNow(row.chunkX(), row.chunkZ()) == null,
                    "check must not load dormant chunk");
            run(h, new PatchJob(source(h), packet, false, true, false), true, job -> {
                check(h, job.modified() == rows.length, "remote edits missing");
                for (int i = 0; i < rows.length; i++)
                    check(h, level.getBlockState(where.east(i * 16)).is(Blocks.BRICKS), "remote edit failed");
                h.succeed();
            });
        });
    }
}
