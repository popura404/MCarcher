package dev.mapstudio;

import com.mojang.logging.LogUtils;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.registries.Registries;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.block.Block;
import net.minecraftforge.registries.ForgeRegistries;
import org.slf4j.Logger;

import java.io.IOException;
import java.nio.file.Files;
import java.util.Comparator;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One cooperative task per logical server. Registry and world access stay on its tick thread. */
abstract class Work {
    private static final Logger LOG = LogUtils.getLogger();
    private static final ExecutorService FILES = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "MapStudio file IO");
        t.setDaemon(true);
        return t;
    });

    @FunctionalInterface interface FileCall<T> { T call() throws IOException; }

    static <T> CompletableFuture<T> async(FileCall<T> call) {
        return CompletableFuture.supplyAsync(() -> {
            try { return call.call(); }
            catch (IOException e) { throw new CompletionException(e); }
        }, FILES);
    }

    final CommandSourceStack sender;
    final MinecraftServer server;
    final PatchFiles files;
    private boolean done;
    private boolean success;
    private String result;
    int tick;

    Work(CommandSourceStack sender) {
        this.sender = sender;
        this.server = sender.getServer();
        this.files = PatchFiles.forServer(server);
    }

    abstract String status();
    abstract void advance(long deadline);
    void onEnd() { }
    String recovery() { return ""; }

    boolean done() { return done; }
    boolean success() { return success; }
    String result() { return result; }

    final void step() {
        if (done) return;
        try {
            tick++;
            advance(System.nanoTime() + 3_000_000L);
            if (!done && tick % 200 == 0) send(status(), false);
        } catch (RuntimeException failure) {
            Throwable cause = failure;
            while (cause instanceof CompletionException && cause.getCause() != null) cause = cause.getCause();
            if (!(cause instanceof IllegalArgumentException)) LOG.error("MCarcher task failed", cause);
            String reason = cause instanceof IllegalArgumentException || cause instanceof IllegalStateException
                    ? cause.getMessage() : "无法读取或写入数据，请检查 JSON、磁盘空间和服务器日志。";
            finish(false, reason == null ? "任务失败。" : reason);
        }
    }

    final void finish(boolean ok, String message) {
        if (done) return;
        done = true;
        success = ok;
        try {
            onEnd();
        } catch (RuntimeException failure) {
            success = false;
            LOG.error("MCarcher finalization failed", failure);
            message += " 保存进度异常，请核对回退记录和备份。";
        }
        result = message + recovery();
        send(result, !success);
    }

    final void send(String text, boolean error) {
        String value = "[MCarcher] " + text;
        LOG.info("{}", value);
        Component msg = Component.literal(value);
        if (error) sender.sendFailure(msg);
        else sender.sendSuccess(() -> msg, false);
    }

    static final class History extends Work {
        private final CompletableFuture<List<String>> result;

        History(CommandSourceStack sender) {
            super(sender);
            result = async(() -> {
                var dir = files.history();
                try (var stream = Files.list(dir)) {
                    var names = stream.map(p -> p.getFileName().toString())
                            .filter(s -> s.matches("[0-9]{8}-[0-9]{6}-[0-9a-f-]{12}\\.progress"))
                            .sorted(Comparator.reverseOrder()).toList();
                    List<String> ids = new ArrayList<>();
                    for (String name : names) {
                        String id = name.substring(0, name.length() - ".progress".length());
                        try {
                            int count = files.readCheckpoint(id, Patch.MAX_ROWS);
                            if (Files.isRegularFile(dir.resolve(id + ".json"))) ids.add(id + " (尝试前 " + count + " 项)");
                        } catch (IllegalArgumentException invalid) {
                            // Skip aborted jobs with no attempted changes.
                        }
                        if (ids.size() == 6) break;
                    }
                    return ids;
                }
            });
        }
        @Override String status() { return "读取当前世界的回退记录。"; }
        @Override void advance(long deadline) {
            if (!result.isDone()) return;
            List<String> ids = result.join();
            finish(true, ids.isEmpty() ? "当前存档暂无回退记录。"
                    : "最近操作，先用 /mapstudio undo <id> 检查\n" + String.join("\n", ids));
        }
    }

    static final class Catalog extends Work {
        private final Iterator<Block> blocks = ForgeRegistries.BLOCKS.iterator();
        private final List<States.Description> result = new ArrayList<>();
        private CompletableFuture<Integer> work;
        private int observations = 65_536;
        private int biomeCount;

        Catalog(CommandSourceStack sender) { super(sender); }
        @Override String status() { return "读取游戏方块目录，已处理 " + result.size() + " 种。"; }

        @Override void advance(long deadline) {
            if (work != null) {
                if (work.isDone()) finish(true, "已保存 " + work.join() + " 种方块与 " + biomeCount + " 种群系到 config/mapstudio/catalog.json。");
                return;
            }
            int left = 512;
            do {
                if (!blocks.hasNext()) {
                    List<String> biomes = server.registryAccess().registryOrThrow(Registries.BIOME).keySet()
                            .stream().map(Object::toString).sorted().toList();
                    biomeCount = biomes.size();
                    Patch.require(biomeCount > 0 && biomeCount <= Patch.MAX_PALETTE, "群系目录为空或超过 65,536 项。");
                    work = async(() -> {
                        files.writeCatalog(out -> States.writeCatalog(out, result, biomes));
                        return result.size();
                    });
                    return;
                }
                var entry = States.describe(blocks.next(), observations);
                result.add(entry);
                observations -= entry.physics().size();
            } while (--left > 0 && System.nanoTime() < deadline);
        }
    }
}
