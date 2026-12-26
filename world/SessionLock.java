import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Base64;

// Source-file mode: no compiled helper is written to the server or save.
class SessionLock {
    public static void main(String[] args) throws IOException {
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
        String line = input.readLine();
        if (line == null) return;
        Path root = Path.of(new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8));
        Path file = root.resolve("session.lock");
        if (!root.isAbsolute() || !root.equals(root.toRealPath()) ||
                !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        if (Files.exists(file, LinkOption.NOFOLLOW_LINKS) &&
                !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        // Use the same OS file lock as Minecraft. Do not truncate, write to
        // or unlink the lock file, even if this operation created it.
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.CREATE,
                StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
             FileLock lock = channel.tryLock()) {
            System.out.println(lock == null ? "BUSY" : "LOCKED");
            System.out.flush();
            if (lock != null) input.read();
        }
    }
}
