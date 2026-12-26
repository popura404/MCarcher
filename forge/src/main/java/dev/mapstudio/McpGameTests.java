package dev.mapstudio;

import com.mojang.brigadier.exceptions.CommandSyntaxException;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraftforge.gametest.GameTestHolder;
import net.minecraftforge.gametest.PrefixGameTestTemplate;

import java.nio.file.Path;

/** End-to-end check of the actual MCP acceptance export in a separate, disposable world. */
@GameTestHolder("mapstudio_mcp")
@PrefixGameTestTemplate(false)
public final class McpGameTests {
    private static final int FLAGS = Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE | Block.UPDATE_SUPPRESS_DROPS;

    private static BlockPos position(Patch.Row row) {
        return new BlockPos(row.x(), row.y(), row.z());
    }

    private static int execute(CommandSourceStack src, String command) {
        try {
            return src.getServer().getCommands().getDispatcher().execute(command, src);
        } catch (CommandSyntaxException error) {
            throw new AssertionError(error);
        }
    }

    // The GameTest server places a 3x3 beacon after the assertions have passed.
    // Flip a 16-long empty fixture so its beacon lands south of the patch (z <= 6).
    @GameTest(template = "mcp", rotationSteps = 2, timeoutTicks = 1200)
    public static void mcpAcceptance(GameTestHelper h) throws Exception {
        var level = h.getLevel();
        var server = level.getServer();
        var src = server.createCommandSourceStack().withLevel(level).withSuppressedOutput();
        var files = PatchFiles.forServer(server);
        var world = files.worldRoot().toRealPath();
        h.assertTrue(world.endsWith(Path.of("verification", "mcp", "world"))
                && world.getParent().equals(Path.of("").toRealPath()), "expected isolated MCP QA world");
        h.assertTrue(h.absolutePos(BlockPos.ZERO).getZ() >= 12, "test beacon overlaps MCP export");
        var packet = files.load("build", false);
        h.assertTrue(packet.rows().length == 4722 && packet.dimension().equals("minecraft:overworld"),
                "wrong MCP fixture");
        BlockState[] palette = packet.palette().stream().map(States::parse).toArray(BlockState[]::new);
        for (var row : packet.rows()) {
            h.assertTrue(row.expected() >= 0 && row.x() >= -49 && row.x() <= 49
                    && row.y() >= -62 && row.y() <= -49 && row.z() >= -35 && row.z() <= 6,
                    "unexpected row " + row.location());
            h.assertTrue(palette[row.expected()] != palette[row.next()], "no-op " + row.location());
        }
        int restored = 0;
        for (var row : packet.rows()) {
            var pos = position(row);
            var base = palette[row.expected()];
            if (level.getBlockState(pos) != base) {
                h.assertTrue(level.setBlock(pos, base, FLAGS), "cannot stage " + row.location());
                restored++;
            }
        }
        System.out.println("MCarcher MCP fixture: restored " + restored + " original cells in isolated test world");
        assertStates(h, packet, palette, false);
        h.assertTrue(execute(src, "mapstudio check build") == 1, "preview command not accepted");
        h.runAfterDelay(1, () -> applyAfterCheck(h, src, packet, palette));
    }

    private static void assertStates(GameTestHelper h, Patch packet, BlockState[] palette, boolean built) {
        for (var row : packet.rows()) {
            var observed = h.getLevel().getBlockState(position(row));
            var target = palette[built ? row.next() : row.expected()];
            if (observed != target) h.fail(row.location() + " got " + States.name(observed)
                    + ", expected " + States.name(target));
        }
    }

    private static void applyAfterCheck(GameTestHelper h, CommandSourceStack src, Patch packet, BlockState[] palette) {
        if (execute(src, "mapstudio apply build") != 1) {
            // One job at a time. The preview still owns the command queue.
            h.runAfterDelay(1, () -> applyAfterCheck(h, src, packet, palette));
            return;
        }
        // The new task has not run yet. The entire preview must have been read-only.
        assertStates(h, packet, palette, false);
        h.runAfterDelay(1, () -> afterWrite(h, packet, palette));
    }

    private static void afterWrite(GameTestHelper h, Patch packet, BlockState[] palette) {
        var last = packet.rows()[packet.rows().length - 1];
        if (h.getLevel().getBlockState(position(last)) != palette[last.next()]) {
            h.runAfterDelay(1, () -> afterWrite(h, packet, palette));
            return;
        }
        h.runAfterDelay(12, () -> {
            assertStates(h, packet, palette, true);
            h.succeed();
        });
    }
}
