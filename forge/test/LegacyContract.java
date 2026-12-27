package dev.mapstudio;

import com.google.gson.stream.JsonReader;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** Compiled against the previous JAR (or that release's exact source). */
public final class LegacyContract {
    public static void main(String[] args) throws IOException {
        try (var json = new JsonReader(Files.newBufferedReader(Path.of(args[0])))) {
            if (Patch.read(json, false).rows().length != 3) throw new AssertionError("legacy block patch unreadable");
        }
        for (int i = 1; i < args.length; i++) {
            try (var json = new JsonReader(Files.newBufferedReader(Path.of(args[i])))) {
                Patch.read(json, false);
                throw new AssertionError("old Forge accepted biome data without implementing it");
            } catch (IllegalArgumentException expected) {
                System.out.println("Forge 0.1.0 refused " + Path.of(args[i]).getFileName() + " as required.");
            }
        }
    }
}
