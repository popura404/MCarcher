package dev.mapstudio;

import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonWriter;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraftforge.fml.loading.FMLPaths;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.nio.ByteBuffer;
import java.nio.channels.Channels;
import java.nio.channels.FileChannel;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

import static dev.mapstudio.Patch.require;

/** Public input and private, world-scoped recovery data have disjoint roots. */
record PatchFiles(Path configRoot, Path worldRoot) {
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern RESERVED = Pattern.compile("CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]|CATALOG");
    private static final long MAX_BYTES = 64L << 20;
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss", Locale.ROOT);

    static PatchFiles forServer(MinecraftServer server) {
        return new PatchFiles(FMLPaths.CONFIGDIR.get(), server.getWorldPath(LevelResource.ROOT));
    }

    static String checked(String name) {
        require(NAME.matcher(name).matches() && !RESERVED.matcher(name.toUpperCase(Locale.ROOT)).matches(),
                "包名请使用 1 到 64 位英文字母、数字、- 或 _，省略 .json，避开系统保留名和 catalog。");
        return name;
    }

    static String newId() {
        return STAMP.format(LocalDateTime.now()) + "-" + UUID.randomUUID().toString().substring(0, 12);
    }

    private static Path safeChild(Path root, String segment) throws IOException {
        Path base = root.toRealPath();
        Path child = base.resolve(segment);
        if (!Files.exists(child, LinkOption.NOFOLLOW_LINKS)) Files.createDirectory(child);
        require(Files.isDirectory(child, LinkOption.NOFOLLOW_LINKS)
                && child.toRealPath().getParent().equals(base), "目录不可用或指向其他位置。");
        return child;
    }

    Path inbox() throws IOException {
        return safeChild(configRoot, "mapstudio");
    }

    Path history() throws IOException {
        return safeChild(safeChild(worldRoot, "mapstudio"), "history");
    }

    Patch load(String name, boolean undo) throws IOException {
        Path folder = undo ? history() : inbox();
        Path path = folder.resolve(checked(name) + ".json");
        require(Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS),
                (undo ? "当前世界 mapstudio/history" : "config/mapstudio") + " 中未找到 " + name + ".json。");
        try (FileChannel input = FileChannel.open(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            long size = input.size();
            require(size >= 2 && size <= MAX_BYTES, "施工包为空或超过 64 MiB。");
            try (Reader reader = new BufferedReader(new InputStreamReader(Channels.newInputStream(input),
                    StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)));
                 JsonReader json = new JsonReader(reader)) {
                Patch result = Patch.read(json, undo);
                require(input.size() == size, "读取期间施工包发生变化，请重试。");
                return result;
            }
        }
    }

    @FunctionalInterface interface WriteJson { void write(JsonWriter out) throws IOException; }

    void writeCatalog(WriteJson content) throws IOException {
        atomic(inbox().resolve("catalog.json"), content, true);
    }

    void writeInverse(String id, Patch inverse) throws IOException {
        atomic(history().resolve(checked(id) + ".json"), inverse::write, false);
    }

    private static void atomic(Path path, WriteJson content, boolean replace) throws IOException {
        if (Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
            require(replace && Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS), "输出文件已存在或目标无效。");
        }
        Path tmp = Files.createTempFile(path.getParent(), ".mapstudio-", ".part");
        try {
            try (FileChannel channel = FileChannel.open(tmp, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
                 JsonWriter out = new JsonWriter(new BufferedWriter(new OutputStreamWriter(
                         Channels.newOutputStream(channel), StandardCharsets.UTF_8)))) {
                content.write(out);
                out.flush();
                require(replace || channel.size() <= MAX_BYTES, "回退包超过 64 MiB，请拆分施工范围。");
                channel.force(true);
            }
            try {
                if (replace) replaceCatalog(tmp, path);
                else Files.move(tmp, path, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException unsupported) {
                if (replace) Files.move(tmp, path, StandardCopyOption.REPLACE_EXISTING);
                else Files.move(tmp, path);
            }
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    // A concurrent reader can briefly deny replacement on Windows. Only retry
    // publication of the public catalog. Never truncate it or retry history I/O.
    private static void replaceCatalog(Path tmp, Path path) throws IOException {
        for (int attempt = 0; ; attempt++) {
            try {
                Files.move(tmp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                return;
            } catch (AccessDeniedException denied) {
                if (attempt == 5 || !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw denied;
                try {
                    Thread.sleep(5L << attempt);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IOException("写入方块目录已中断。", interrupted);
                }
            }
        }
    }

    /** Mark the rows that may have been attempted. A torn or missing write never widens a recovery. */
    void checkpoint(String id, int prefix) throws IOException {
        Path path = history().resolve(checked(id) + ".progress");
        ByteBuffer record = ByteBuffer.allocate(8).putInt(prefix).putInt(~prefix).flip();
        try (FileChannel f = FileChannel.open(path, StandardOpenOption.WRITE, StandardOpenOption.CREATE,
                StandardOpenOption.APPEND, LinkOption.NOFOLLOW_LINKS)) {
            while (record.hasRemaining()) f.write(record);
            f.force(true);
        }
    }

    int readCheckpoint(String id, int max) throws IOException {
        Path path = history().resolve(checked(id) + ".progress");
        require(Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS), "找不到已施工的批次记录。");
        try (FileChannel f = FileChannel.open(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            long size = f.size();
            require(size > 0 && size <= 8L * (max + 3), "批次记录长度异常。");
            ByteBuffer data = ByteBuffer.allocate((int) size);
            while (data.hasRemaining() && f.read(data) >= 0) { }
            data.flip();
            int count = 0;
            while (data.remaining() >= 8) {
                int n = data.getInt();
                require(n >= 0 && n <= max && data.getInt() == ~n, "批次记录损坏，请恢复备份。");
                count = n;
            }
            require(count > 0, "该操作未写入任何方块或群系。");
            return count;
        }
    }
}
