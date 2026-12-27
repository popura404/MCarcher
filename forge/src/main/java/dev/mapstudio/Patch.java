package dev.mapstudio;

import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import com.google.gson.stream.JsonWriter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Strict, streaming input. The parser never resolves paths, loads classes, or touches a level. */
record Patch(String dimension, List<String> palette, List<String> biomePalette, Row[] rows) {
    static final String FORMAT = "mc-map-patch-1";
    static final String BIOME_FORMAT = "mc-map-patch-2";
    static final int DATA_VERSION = 3465;
    static final int MAX_ROWS = 500_000;
    static final int MAX_PALETTE = 65_536;
    static final int MAX_COMPONENT = 2048;
    static final int MAX_COORDINATE = 29_999_983;

    Patch(String dimension, List<String> palette, Row[] rows) {
        this(dimension, palette, List.of(), rows);
    }

    // Store the minimum block corner internally for both row kinds. On the
    // wire a biome location is always the signed quart-cell coordinate.
    record Row(int x, int y, int z, int next, int expected, boolean biome) {
        Row(int x, int y, int z, int next, int expected) { this(x, y, z, next, expected, false); }
        int chunkX() { return x >> 4; }
        int chunkZ() { return z >> 4; }
        String location() { return (biome ? "群系单元起点 " : "") + "(" + x + ", " + y + ", " + z + ")"; }
    }

    // A checkpoint is a prefix of this canonical order, including mixed
    // chunks. Re-reading the two arrays must reproduce the same prefix.
    private static final Comparator<Row> ORDER = Comparator.comparingInt(Row::chunkX)
            .thenComparingInt(Row::chunkZ).thenComparing(Row::biome).thenComparingInt(Row::y)
            .thenComparingInt(Row::z).thenComparingInt(Row::x);

    static Patch read(JsonReader json, boolean history) throws IOException {
        json.setLenient(false);
        String format = null;
        String dimension = null;
        List<String> palette = new ArrayList<>();
        List<String> biomes = new ArrayList<>();
        List<Row> rows = new ArrayList<>();
        int biomeCount = 0;
        Set<String> seen = new HashSet<>();
        json.beginObject();
        while (json.hasNext()) {
            String key = json.nextName();
            require(seen.add(key), "施工包有重复字段。");
            switch (key) {
                case "format" -> format = string(json);
                case "dimension" -> dimension = string(json);
                case "dataVersion" -> require(integer(json) == DATA_VERSION, "只接受 1.20.1 的数据版本 3465。");
                case "palette", "biomePalette" -> {
                    List<String> entries = key.equals("palette") ? palette : biomes;
                    json.beginArray();
                    while (json.hasNext()) {
                        require(entries.size() < MAX_PALETTE, "方块或群系调色板超过 65,536 项，请分批导出。");
                        entries.add(string(json));
                    }
                    json.endArray();
                }
                case "changes", "biomeChanges" -> {
                    boolean biome = key.equals("biomeChanges");
                    json.beginArray();
                    while (json.hasNext()) {
                        require(rows.size() < MAX_ROWS, "方块与群系合计改动超过 500,000 项，请按区域拆分。");
                        json.beginArray();
                        int x = integer(json), y = integer(json), z = integer(json);
                        if (biome) {
                            require(4L*x >= -MAX_COORDINATE && 4L*x+3 <= MAX_COORDINATE
                                    && 4L*z >= -MAX_COORDINATE && 4L*z+3 <= MAX_COORDINATE
                                    && y >= -512 && y < 512, "群系单元坐标越界。");
                            x *= 4; y *= 4; z *= 4;
                            biomeCount++;
                        }
                        Row row = new Row(x, y, z, integer(json), integer(json), biome);
                        require(!json.hasNext(), "每一行必须恰好包含 5 个整数。");
                        json.endArray();
                        require(row.x >= -MAX_COORDINATE && row.x <= MAX_COORDINATE
                                && row.z >= -MAX_COORDINATE && row.z <= MAX_COORDINATE
                                && row.y >= -2048 && row.y < 2048, "方块坐标越界。");
                        if (history || biome) require(row.expected >= 0, "群系变更或回退记录缺少原值。");
                        rows.add(row);
                    }
                    json.endArray();
                }
                case "meta" -> json.skipValue();
                default -> throw new IllegalArgumentException("包含未知字段，请用 export_design 重新导出施工包。");
            }
        }
        json.endObject();
        require(json.peek() == JsonToken.END_DOCUMENT, "施工包尾部有额外内容。");
        if (BIOME_FORMAT.equals(format)) {
            require(biomeCount > 0 && !biomes.isEmpty(), "第二版施工包缺少群系或群系改动。");
        } else {
            require(FORMAT.equals(format), "不支持的施工包格式。");
            require(!seen.contains("biomeChanges") && !seen.contains("biomePalette"), "第一版施工包不能包含群系。");
        }
        require(dimension != null && dimension.indexOf(':') > 0, "缺少有效维度。");
        require(seen.contains("changes") && seen.contains("palette") && !rows.isEmpty(), "施工包缺少方块字段或改动。");
        Row[] sorted = rows.toArray(Row[]::new);
        Arrays.sort(sorted, ORDER);
        Row prev = null;
        for (Row row : sorted) {
            int size = row.biome ? biomes.size() : palette.size();
            if (row.next < 0 || row.next >= size || row.expected < -1 || row.expected >= size) {
                throw new IllegalArgumentException("无效的调色板索引 " + row.location());
            }
            if (prev != null && ORDER.compare(prev, row) == 0) {
                throw new IllegalArgumentException("重复坐标 " + row.location());
            }
            prev = row;
        }
        return new Patch(dimension, List.copyOf(palette), List.copyOf(biomes), sorted);
    }

    void write(JsonWriter out) throws IOException {
        boolean mixed = !biomePalette.isEmpty();
        out.beginObject().name("format").value(mixed ? BIOME_FORMAT : FORMAT)
                .name("dimension").value(dimension).name("dataVersion").value(DATA_VERSION);
        writeRows(out, false);
        if (mixed) writeRows(out, true);
        out.endObject();
    }

    private void writeRows(JsonWriter out, boolean biome) throws IOException {
        out.name(biome ? "biomePalette" : "palette").beginArray();
        for (String state : biome ? biomePalette : palette) out.value(state);
        out.endArray().name(biome ? "biomeChanges" : "changes").beginArray();
        int unit = biome ? 4 : 1;
        for (Row row : rows) {
            if (row.biome != biome) continue;
            out.beginArray().value(row.x / unit).value(row.y / unit).value(row.z / unit)
                    .value(row.next).value(row.expected).endArray();
        }
        out.endArray();
    }

    private static String string(JsonReader json) throws IOException {
        require(json.peek() == JsonToken.STRING, "字符串字段类型错误。");
        String text = json.nextString();
        require(!text.isEmpty() && text.length() <= MAX_COMPONENT, "方块、群系或维度名称为空或过长。");
        return text;
    }

    private static int integer(JsonReader json) throws IOException {
        require(json.peek() == JsonToken.NUMBER, "方块坐标和索引必须是整数。");
        try {
            return Integer.parseInt(json.nextString());
        } catch (NumberFormatException invalid) {
            throw new IllegalArgumentException("坐标和索引不允许小数、指数和过大的整数。");
        }
    }

    static void require(boolean condition, String message) {
        if (!condition) throw new IllegalArgumentException(message);
    }
}
