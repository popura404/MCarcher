package dev.mapstudio;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.tags.BlockTags;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraftforge.event.server.ServerStartedEvent;
import net.minecraftforge.event.server.ServerStoppingEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.ModList;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.gametest.GameTestHolder;
import net.minecraftforge.gametest.PrefixGameTestTemplate;
import net.minecraftforge.registries.ForgeRegistries;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Separate game JVMs exercise partial and complete recovery against actually saved data. */
@GameTestHolder("mapstudio_terrain")
@PrefixGameTestTemplate(false)
@Mod.EventBusSubscriber(modid = MapStudio.ID)
public final class TerrainGameTests {
    private static final List<String> PACKS = List.of("legacy", "quarts", "mixed");
    private final GameTestHelper h;
    private final ServerLevel level;
    private final ExportGameTests world;
    private final PatchFiles files;
    private final CommandSourceStack source;
    private final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    private final JsonObject report = new JsonObject();
    private final JsonObject journals = new JsonObject();
    private final JsonArray commands = new JsonArray();
    private final String phase;
    private String partial;

    // GameTestServer always clears a box at (0,-60,0), regardless of the
    // requested spawn. Capture actual loaded blocks before tests start.
    // Put them back before comparisons and after the success beacon. The
    // expectations file is never used to repair a mismatched game block.
    private static final HashMap<BlockPos, BlockState> harness = new HashMap<>();
    private static int restoredBefore;

    @SubscribeEvent
    public static void beforeHarness(ServerStartedEvent event) throws IOException {
        if (!"mapstudio_terrain".equals(System.getProperty("forge.enabledGameTestNamespaces"))) return;
        var here = Path.of("").toRealPath();
        if (!here.getParent().getFileName().toString().matches("terrain-[a-zA-Z0-9]{6}")
                || !here.getParent().getParent().endsWith(Path.of("build", "verification"))
                || !PatchFiles.forServer(event.getServer()).worldRoot().toRealPath().equals(here.resolve("world")))
            throw new IllegalStateException("expected disposable terrain test");
        var level = event.getServer().overworld();
        for (var p : BlockPos.betweenClosed(-5, -64, -5, 5, -36, 5)) {
            var state = level.getBlockState(p);
            if (state.hasBlockEntity()) throw new IllegalStateException("unexpected block entity at " + p);
            harness.put(p.immutable(), state);
        }
        level.getGameRules().getRule(GameRules.RULE_RANDOMTICKING).set(0, event.getServer());
    }

    private static int restoreHarness(ServerLevel level, boolean beaconOnly) {
        int changed = 0;
        for (var entry : harness.entrySet()) {
            var actual = level.getBlockState(entry.getKey());
            if (actual != entry.getValue()) {
                // At shutdown only the success beacon is expected. Leave
                // any other discrepancy for the independent disk reader.
                if (beaconOnly && !actual.is(Blocks.BEACON) && !actual.is(Blocks.IRON_BLOCK)
                        && !actual.is(Blocks.LIME_STAINED_GLASS)) continue;
                level.setBlock(entry.getKey(), entry.getValue(),
                        Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE | Block.UPDATE_SUPPRESS_DROPS);
                changed++;
            }
        }
        return changed;
    }

    @SubscribeEvent
    public static void afterHarness(ServerStoppingEvent event) throws IOException {
        if (harness.isEmpty()) return;
        int restoredAfter = restoreHarness(event.getServer().overworld(), true);
        Files.writeString(Path.of("harness-" + Files.readString(Path.of("phase.txt")).trim() + ".json"),
                "[" + restoredBefore + "," + restoredAfter + "]");
        harness.clear();
    }

    // The GameTest server runs as fast as possible. A single disk flush or
    // asynchronous chunk read can span many ticks even on a fast machine.
    @GameTest(template = "empty", timeoutTicks = 240000)
    public static void fromExport(GameTestHelper h) throws IOException {
        new TerrainGameTests(h).run();
    }

    private TerrainGameTests(GameTestHelper h) throws IOException {
        this.h = h;
        this.level = h.getLevel();
        this.world = new ExportGameTests(h);
        var server = level.getServer();
        this.source = server.createCommandSourceStack().withLevel(level).withSuppressedOutput();
        this.files = PatchFiles.forServer(server);
        var here = Path.of("").toRealPath();
        h.assertTrue(here.getParent().getFileName().toString().matches("terrain-[a-zA-Z0-9]{6}")
                && here.getParent().getParent().endsWith(Path.of("build", "verification"))
                && files.worldRoot().toRealPath().equals(here.resolve("world")), "expected disposable exported copy");
        var input = json("fixture.json");
        h.assertTrue(!harness.isEmpty(), "no pre-harness snapshot");
        restoredBefore = restoreHarness(level, false);
        this.phase = Files.readString(Path.of("phase.txt")).trim();
        report.addProperty("phase", phase);
        level.getGameRules().getRule(GameRules.RULE_RANDOMTICKING).set(0, server);
        world.checkMetadata(input);
    }

    private static JsonObject json(String name) throws IOException {
        return JsonParser.parseString(Files.readString(Path.of(name))).getAsJsonObject();
    }

    private void run() throws IOException {
        switch (phase) {
            case "interrupt" -> {
                queue.add(() -> compare(false));
                queue.add(() -> catalog(new Work.Catalog(source)));
                queue.add(() -> interrupt(new PatchJob(source, "interrupt", false, true, false), true));
            }
            case "apply" -> apply();
            case "undo" -> undo();
            case "bundleCheck", "bundleApply", "bundleUndo" -> bundle();
            case "cityCatalog" -> {
                checkStrata();
                queue.add(() -> compare(false));
                queue.add(() -> catalog(new Work.Catalog(source)));
            }
            case "example" -> queue.add(() -> compare(false));
            default -> throw new IllegalArgumentException("unexpected test phase " + phase);
        }
        queue.add(() -> {
            try {
                level.save(null, true, false);
                report.add("journals", journals);
                if (commands.size() != 0) report.add("commands", commands);
                Files.writeString(Path.of(phase + ".json"), report.toString());
            } catch (IOException e) { h.fail(e.toString()); }
            System.out.println("MCarcher terrain " + report);
            h.succeed();
        });
        proceed();
    }

    private void compare(boolean inspect) {
        try { world.compare(report, inspect); }
        catch (IOException e) { h.fail(e.toString()); }
        proceed();
    }

    // Use the separate content mod exactly as loaded by Forge. No block or
    // item registration is performed by the city tests or construction JAR.
    private void checkStrata() {
        String id = "mcarcher_strata:banded_stone";
        var item = ForgeRegistries.ITEMS.getValue(States.key(id));
        var vertical = States.parse(id);
        h.assertTrue(item instanceof BlockItem block && block.getBlock() == vertical.getBlock(),
                "missing banded stone block item");
        h.assertTrue(States.name(vertical).equals(id + "[axis=y]"), "unexpected default state");
        var x = States.parse(id + "[axis=x]");
        var z = States.parse(id + "[axis=z]");
        h.assertTrue(x.rotate(Rotation.CLOCKWISE_90) == z && z.rotate(Rotation.CLOCKWISE_90) == x,
                "band normals did not rotate with the block");
        for (var state : List.of(x, vertical, z)) {
            h.assertTrue(state.is(BlockTags.MINEABLE_WITH_PICKAXE), "missing mining tag");
            var drops = Block.getDrops(state, level, level.getSharedSpawnPos(), null, null, new ItemStack(Items.IRON_PICKAXE));
            h.assertTrue(drops.size() == 1 && drops.get(0).is(item) && drops.get(0).getCount() == 1,
                    "banded stone did not drop its block item");
        }
        report.addProperty("item", id);
        report.addProperty("rotations", 2);
        report.addProperty("miningStates", 3);
    }

    private void proceed() {
        h.runAfterDelay(1, queue.removeFirst());
    }

    private void checkQuarts() {
        int changed = 0;
        for (int i = 0; i < 64; i++) {
            int x = i & 3, z = (i >> 2) & 3, y = 16 + (i >> 4);
            var p = new BlockPos(4*x, 4*y, 4*z);
            boolean river = x < 2 && z < 2 && y < 18;
            var expected = river ? Biomes.RIVER : Biomes.PLAINS;
            h.assertTrue(ChunkAccess.biome(level.getChunkAt(p), p).equals(expected.location()), "wrong quart " + p);
            if (river) changed++;
        }
        h.assertTrue(changed == 8, "unexpected river count");
        report.addProperty("riverCells", changed);
        report.addProperty("untouchedCells", 64 - changed);
        proceed();
    }

    private void assertPacket(String name, boolean applied) {
        try {
            Patch packet = files.load(name, false);
            var states = packet.palette().stream().map(States::parse).toList();
            for (var row : packet.rows()) {
                var pos = new BlockPos(row.x(), row.y(), row.z());
                int id = applied ? row.next() : row.expected();
                if (row.biome()) {
                    String actual = ChunkAccess.biome(level.getChunkAt(pos), pos).toString();
                    h.assertTrue(actual.equals(packet.biomePalette().get(id)), name + " wrong biome at " + pos + ": " + actual);
                } else {
                    var actual = level.getBlockState(pos);
                    if (actual != states.get(id)) h.fail(name + " wrong state at " + pos + ": " + actual);
                }
            }
        } catch (IOException e) { h.fail(e.toString()); }
    }

    private void submit(Supplier<String> name, boolean undo, boolean write, boolean success, Consumer<PatchJob> after) {
        queue.add(() -> step(new PatchJob(source, name.get(), undo, write, undo && write), success, after));
    }

    // Dispatch real, authorized server console commands for the city. Observe
    // the job created by the command without exposing test hooks in the mod.
    // Only MapStudio's production tick handler is allowed to advance it.
    private void bundleCommand(boolean city, String name, boolean undo, boolean write, Consumer<PatchJob> after) {
        if (!city) {
            submit(() -> name, undo, write, true, after);
            return;
        }
        queue.add(() -> {
            String verb = undo ? "undo" : write ? "apply" : "check";
            String command = "mapstudio " + verb + " " + name + (write ? " confirm" : "");
            int accepted = source.getServer().getCommands().performPrefixedCommand(source, command);
            h.assertTrue(accepted == 1, "command rejected " + command);
            commands.add("/" + command);
            try {
                var mod = ModList.get().getModContainerById(MapStudio.ID).orElseThrow().getMod();
                var field = MapStudio.class.getDeclaredField("active");
                h.assertTrue(field.trySetAccessible(), "cannot observe server command");
                var job = (PatchJob) field.get(mod);
                h.assertTrue(job != null, "missing job after " + command);
                observeCommand(job, after);
            } catch (ReflectiveOperationException e) { h.fail(e.toString()); }
        });
    }

    private void observeCommand(PatchJob job, Consumer<PatchJob> after) {
        if (!job.done()) {
            h.runAfterDelay(1, () -> observeCommand(job, after));
            return;
        }
        h.assertTrue(job.success(), job.result());
        after.accept(job);
        proceed();
    }

    private void bundle() throws IOException {
        boolean undo = phase.equals("bundleUndo");
        var fixture = json("fixture.json");
        boolean city = fixture.has("city");
        boolean check = phase.equals("bundleCheck");
        var sizes = fixture.getAsJsonObject("bundle");
        var names = new ArrayList<>(sizes.keySet());
        h.assertTrue(city ? names.size() >= 2 : names.size() == 2, "expected a split linked design");
        var prior = undo ? json("bundleApply.json").getAsJsonObject("journals") : null;
        if (undo) {
            Collections.reverse(names);
            if (city) queue.add(this::compareCity);
        } else queue.add(() -> compare(false));
        if (check) queue.add(() -> catalog(new Work.Catalog(source)));
        for (var name : names) {
            var expected = sizes.getAsJsonObject(name);
            var command = undo ? prior.get(name).getAsString() : name;
            if (undo) {
                // Check persisted changes before touching the first row.
                bundleCommand(city, name, false, true, job -> {
                    readOnly(job);
                    assertPacket(name, true);
                });
            }
            bundleCommand(city, command, undo, false, job -> {
                readOnly(job);
                if (check) assertPacket(name, false);
                report.addProperty(name + "Preflight", true);
            });
            if (check) continue;
            bundleCommand(city, command, undo, true, job -> {
                h.assertTrue(job.journal() != null && job.modified() == expected.get("count").getAsInt()
                        && job.biomeWritten() == expected.get("biomeCount").getAsInt(),
                        "wrong package count " + name);
                journals.addProperty(name, job.journal());
                report.addProperty(name + "Changes", job.modified());
                report.addProperty(name + "Cells", job.biomeWritten());
                assertPacket(name, !undo);
            });
        }
        if (undo || check) queue.add(() -> compare(false));
        else if (city) queue.add(this::compareCity);
    }

    // The staged linked design also contains an independent geology strip.
    // Verify the complete city against the actual ZIP, not packet expectations.
    private void compareCity() {
        var city = new JsonObject();
        try { world.compare(city, false, Path.of("city-expected.bin")); }
        catch (IOException e) { h.fail(e.toString()); }
        report.add("cityReadback", city);
        proceed();
    }

    private void catalog(Work.Catalog task) {
        task.step();
        if (!task.done()) {
            h.runAfterDelay(1, () -> catalog(task));
            return;
        }
        h.assertTrue(task.success(), task.result());
        proceed();
    }

    private void step(PatchJob job, boolean expected, Consumer<PatchJob> after) {
        job.step();
        if (!job.done()) {
            h.runAfterDelay(1, () -> step(job, expected, after));
            return;
        }
        h.assertTrue(job.success() == expected, "expected " + expected + ", got " + job.result());
        if (!expected) h.assertTrue(job.modified() == 0, "preflight or stale write changed world");
        after.accept(job);
        proceed();
    }

    private void readOnly(PatchJob job) {
        h.assertTrue(job.modified() == 0 && job.journal() == null, "unexpected write or rollback log");
    }

    private void setBiome(BlockPos pos, String id) {
        var key = ResourceKey.create(Registries.BIOME, States.key(id));
        try (var edits = new ChunkAccess(level)) {
            edits.placeBiome(level.getChunkAt(pos), pos, level.registryAccess().registryOrThrow(Registries.BIOME).getHolderOrThrow(key));
        }
    }

    private void stale(PatchJob job) {
        job.step();
        var pos = new BlockPos(-4, -4, 0);
        if (job.done()) {
            h.assertTrue(!job.success() && job.modified() == 0 && job.journal() != null, "late biome conflict not detected");
            h.assertTrue(ChunkAccess.biome(level.getChunkAt(pos), pos).equals(Biomes.DESERT.location()),
                    "late edit was overwritten");
            setBiome(pos, "minecraft:plains");
            assertPacket("quarts", false);
            report.addProperty("staleRefused", true);
            proceed();
        } else {
            if (job.phase() == PatchJob.Phase.PLACE) setBiome(pos, "minecraft:desert");
            h.runAfterDelay(1, () -> stale(job));
        }
    }

    private void interrupt(PatchJob job, boolean stale) {
        job.step();
        h.assertTrue(!job.done(), "expected an incomplete mixed job, got " + job.result());
        if (job.biomeWritten() == 0) {
            h.runAfterDelay(1, () -> interrupt(job, stale));
            return;
        }
        int prefix = job.modified();
        h.assertTrue(prefix > 2050 && prefix < 2650, "wrong interruption window");
        if (stale) {
            // A player changes exactly the next cell between ticks. Leave
            // the successfully written prefix on disk until the next JVM.
            try {
                var next = files.load("interrupt", false).rows()[prefix];
                var target = new BlockPos(next.x(), next.y(), next.z());
                setBiome(target, "minecraft:desert");
                job.step();
                h.assertTrue(job.done() && !job.success() && job.modified() == prefix,
                        "partial job ignored a late change");
                h.assertTrue(ChunkAccess.biome(level.getChunkAt(target), target).equals(Biomes.DESERT.location()),
                        "partial job modified a stale position");
                setBiome(target, "minecraft:plains");
            } catch (IOException e) { h.fail(e.toString()); }
        } else {
            job.finish(false, "cancel after a mixed checkpoint");
        }
        partial = job.journal();
        try {
            h.assertTrue(files.readCheckpoint(partial, 2650) == prefix, "journal prefix does not match attempted rows");
        } catch (IOException e) { h.fail(e.toString()); }
        String key = stale ? "interrupted" : "cancelled";
        report.addProperty(key, prefix);
        report.addProperty(key + "Journal", partial);
        h.assertTrue(job.result().contains(String.valueOf(prefix)) && job.result().contains(partial),
                "recovery did not identify prefix and journal");
        proceed();
    }

    private void recover() throws IOException {
        var prior = json("interrupt.json");
        var id = prior.get("interruptedJournal").getAsString();
        var count = prior.get("interrupted").getAsInt();
        h.assertTrue(files.readCheckpoint(id, 2650) == count, "torn trailer widened interrupted prefix");
        var rows = files.load("interrupt", false).rows();
        var last = rows[rows.length - 1];
        var untouched = new BlockPos(last.x(), last.y(), last.z());
        // A later change beyond the attempted range must neither be
        // overwritten nor prevent recovery of the actual partial write.
        queue.add(() -> {
            setBiome(untouched, "minecraft:desert");
            proceed();
        });
        submit(() -> id, true, false, true, this::readOnly);
        submit(() -> id, true, true, true, job -> {
            h.assertTrue(job.modified() == count, "recovery did not use the exact interrupted prefix");
            h.assertTrue(ChunkAccess.biome(level.getChunkAt(untouched), untouched).equals(Biomes.DESERT.location()),
                    "recovery exceeded the attempted range");
            setBiome(untouched, "minecraft:plains");
            assertPacket("interrupt", false);
            report.addProperty("recovered", count);
            report.addProperty("recoveryJournal", job.journal());
        });
    }

    private void apply() throws IOException {
        recover();
        // The remote generated chunk must be checked without loading it.
        h.assertTrue(level.getChunkSource().getChunkNow(50, -50) == null, "remote chunk unexpectedly loaded");
        submit(() -> "mixed", false, false, true, job -> {
            readOnly(job);
            h.assertTrue(level.getChunkSource().getChunkNow(50, -50) == null, "check loaded a dormant biome chunk");
            report.addProperty("dormantRead", true);
        });
        queue.add(() -> compare(true));
        queue.add(this::checkQuarts);
        queue.add(() -> {
            world.activateWaterAndSand();
            h.runAfterDelay(200, () -> {
                world.checkUpdates(report);
                compare(false);
            });
        });
        for (var name : List.of("unregistered", "conflict", "absent", "downgrade", "badcell", "noexpected")) {
            submit(() -> name, false, true, false, job -> {
                readOnly(job);
                report.addProperty("refused-" + name, true);
            });
        }
        queue.add(() -> stale(new PatchJob(source, "quarts", false, true, false)));
        queue.add(() -> interrupt(new PatchJob(source, "interrupt", false, true, false), false));
        submit(() -> partial, true, false, true, this::readOnly);
        submit(() -> partial, true, true, true, job -> {
            h.assertTrue(job.modified() == report.get("cancelled").getAsInt(), "partial undo widened or lost rows");
            assertPacket("interrupt", false);
        });
        queue.add(() -> compare(false));
        for (var name : PACKS) {
            submit(() -> name, false, false, true, job -> {
                readOnly(job);
                assertPacket(name, false);
            });
            submit(() -> name, false, true, true, job -> {
                h.assertTrue(job.modified() > 0 && job.journal() != null, "missing journal " + name);
                journals.addProperty(name, job.journal());
                report.addProperty(name + "Changes", job.modified());
                report.addProperty(name + "Cells", job.biomeWritten());
                assertPacket(name, true);
            });
        }
    }

    private void undo() throws IOException {
        var previous = json("apply.json");
        var prior = previous.getAsJsonObject("journals");
        for (var name : PACKS) {
            assertPacket(name, true);
            submit(() -> name, false, true, true, job -> {
                readOnly(job);
                assertPacket(name, true);
            });
        }
        // A player's change to a single cell must also protect all other
        // edits in that mixed packet from an otherwise valid rollback.
        var pos = new BlockPos(20, 64, 20);
        queue.add(() -> {
            setBiome(pos, "minecraft:desert");
            proceed();
        });
        submit(() -> prior.get("mixed").getAsString(), true, true, false, job -> {
            readOnly(job);
            h.assertTrue(ChunkAccess.biome(level.getChunkAt(pos), pos).equals(Biomes.DESERT.location()),
                    "undo erased a player's biome edit");
            setBiome(pos, "mapstudio:fixture_wetland");
            assertPacket("mixed", true);
            report.addProperty("protectedLaterEdit", true);
        });
        for (var name : List.of("mixed", "quarts", "legacy")) {
            var journal = prior.get(name).getAsString();
            submit(() -> journal, true, false, true, job -> {
                readOnly(job);
                assertPacket(name, true);
            });
            submit(() -> journal, true, true, true, job -> {
                h.assertTrue(job.modified() == previous.get(name + "Changes").getAsInt(), "wrong rollback count " + name);
                journals.addProperty(name, job.journal());
                assertPacket(name, false);
            });
        }
        queue.add(this::checkQuarts);
        queue.add(() -> compare(false));
    }
}
