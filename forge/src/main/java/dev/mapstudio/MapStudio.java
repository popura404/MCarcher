package dev.mapstudio;

import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.context.CommandContext;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;
import net.minecraftforge.common.MinecraftForge;
import net.minecraftforge.event.RegisterCommandsEvent;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.event.server.ServerStoppingEvent;
import net.minecraftforge.fml.common.Mod;

import java.util.function.Supplier;

import static net.minecraft.commands.Commands.argument;
import static net.minecraft.commands.Commands.literal;

/** Only an operator, the integrated host, or the direct server console can issue these local jobs. */
@Mod(MapStudio.ID)
public final class MapStudio {
    static final String ID = "mapstudio";
    private Work active;
    private String previous;

    public MapStudio() {
        MinecraftForge.EVENT_BUS.addListener(this::register);
        MinecraftForge.EVENT_BUS.addListener(this::tick);
        MinecraftForge.EVENT_BUS.addListener(this::stopping);
    }

    static boolean authorized(CommandSourceStack source) {
        if (source.source == source.getServer()) return source.hasPermission(3);
        if (source.source instanceof ServerPlayer player) {
            return source.hasPermission(3) || source.getServer().isSingleplayerOwner(player.getGameProfile());
        }
        return false;
    }

    private static int fail(CommandSourceStack source, String message) {
        source.sendFailure(Component.literal("[MCarcher] " + message));
        return 0;
    }

    private static int reply(CommandSourceStack source, String message) {
        source.sendSuccess(() -> Component.literal("[MCarcher] " + message), false);
        return 1;
    }

    private int queue(CommandSourceStack source, Supplier<Work> create) {
        if (active != null) return fail(source, "已有任务 " + active.status());
        try {
            active = create.get();
            return reply(source, active.status() + "，用 /mapstudio status 查询进度。");
        } catch (IllegalArgumentException invalid) {
            return fail(source, invalid.getMessage());
        }
    }

    private int run(CommandContext<CommandSourceStack> ctx, boolean undo, boolean write, boolean confirm) {
        CommandSourceStack source = ctx.getSource();
        String name = StringArgumentType.getString(ctx, "name");
        return queue(source, () -> new PatchJob(source, name, undo, write, confirm));
    }

    private void register(RegisterCommandsEvent event) {
        event.getDispatcher().register(literal(ID).requires(MapStudio::authorized)
                .executes(c -> reply(c.getSource(), "/mapstudio catalog | check <name> | apply <name> [confirm] | history | undo <id> [confirm] | status | cancel"))
                .then(literal("catalog").executes(c -> queue(c.getSource(), () -> new Work.Catalog(c.getSource()))))
                .then(literal("history").executes(c -> queue(c.getSource(), () -> new Work.History(c.getSource()))))
                .then(literal("check").then(argument("name", StringArgumentType.word())
                        .executes(c -> run(c, false, false, false))))
                .then(literal("apply").then(argument("name", StringArgumentType.word())
                        .executes(c -> run(c, false, true, false))
                        .then(literal("confirm").executes(c -> run(c, false, true, true)))))
                .then(literal("undo").then(argument("name", StringArgumentType.word())
                        .executes(c -> run(c, true, false, false))
                        .then(literal("confirm").executes(c -> run(c, true, true, true)))))
                .then(literal("status").executes(c -> reply(c.getSource(),
                        active != null ? active.status() : previous == null ? "当前没有任务。" : previous)))
                .then(literal("cancel").executes(c -> {
                    if (active == null) return fail(c.getSource(), "当前没有任务。");
                    active.finish(false, "任务已取消，剩余的方块和群系不再写入。");
                    previous = active.result();
                    active = null;
                    return reply(c.getSource(), previous);
                })));
    }

    private void tick(TickEvent.ServerTickEvent event) {
        if (active == null || event.phase != TickEvent.Phase.END || event.getServer() != active.server) return;
        active.step();
        if (active.done()) {
            previous = active.result();
            active = null;
        }
    }

    private void stopping(ServerStoppingEvent event) {
        if (active != null && active.server == event.getServer()) {
            active.finish(false, "服务器正在停止，已中断施工。");
            active = null;
        }
        previous = null;
    }
}
