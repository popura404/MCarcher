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
record Patch(String dimension, List<String> palette, Row[] rows) {
    static final String FORMAT = "mc-map-patch-1";
    static final int DATA_VERSION = 3465;
    static final int MAX_ROWS = 500_000;
    static final int MAX_PALETTE = 65_536;
    static final int MAX_COMPONENT = 2048;
    static final int MAX_COORDINATE = 29_999_983;

    record Row(int x, int y, int z, int next, int expected) {
        int chunkX() { return x >> 4; }
        int chunkZ() { return z >> 4; }
        String location() { return "(" + x + ", " + y + ", " + z + ")"; }
    }

    private static final Comparator<Row> ORDER = Comparator.comparingInt(Row::chunkX)
            .thenComparingInt(Row::chunkZ).thenComparingInt(Row::y)
            .thenComparingInt(Row::z).thenComparingInt(Row::x);

    static Patch read(JsonReader json, boolean history) throws IOException {
        json.setLenient(false);
        String format = null;
        String dimension = null;
        List<String> palette = new ArrayList<>();
        List<Row> rows = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        json.beginObject();
        while (json.hasNext()) {
            String key = json.nextName();
            require(seen.add(key), "施工包有重复字段。");
            switch (key) {
                case "format" -> format = string(json);
                case "dimension" -> dimension = string(json);
                case "dataVersion" -> require(integer(json) == DATA_VERSION, "只接受 1.20.1 的数据版本 3465。");
                case "palette" -> {
                    json.beginArray();
                    while (json.hasNext()) {
                        require(palette.size() < MAX_PALETTE, "方块状态超过 65,536 种，请分批导出。");
                        palette.add(string(json));
                    }
                    json.endArray();
                }
                case "changes" -> {
                    json.beginArray();
                    while (json.hasNext()) {
                        require(rows.size() < MAX_ROWS, "改动超过 500,000 格，请按区域拆分。");
                        json.beginArray();
                        Row row = new Row(integer(json), integer(json), integer(json), integer(json), integer(json));
                        require(!json.hasNext(), "每一行必须恰好包含 5 个整数。");
                        json.endArray();
                        require(row.x >= -MAX_COORDINATE && row.x <= MAX_COORDINATE
                                && row.z >= -MAX_COORDINATE && row.z <= MAX_COORDINATE
                                && row.y >= -2048 && row.y < 2048, "方块坐标越界。");
                        if (history) require(row.expected >= 0, "回退记录缺少原值。");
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
        require(FORMAT.equals(format), "不支持的施工包格式。");
        require(dimension != null && dimension.indexOf(':') > 0, "缺少有效维度。");
        require(!palette.isEmpty() && !rows.isEmpty(), "施工包缺少方块或改动。");
        Row[] sorted = rows.toArray(Row[]::new);
        Arrays.sort(sorted, ORDER);
        Row prev = null;
        for (Row row : sorted) {
            if (row.next < 0 || row.next >= palette.size()
                    || row.expected < -1 || row.expected >= palette.size()) {
                throw new IllegalArgumentException("无效的方块索引 " + row.location());
            }
            if (prev != null && ORDER.compare(prev, row) == 0) {
                throw new IllegalArgumentException("重复坐标 " + row.location());
            }
            prev = row;
        }
        return new Patch(dimension, List.copyOf(palette), sorted);
    }

    void write(JsonWriter out) throws IOException {
        out.beginObject().name("format").value(FORMAT)
                .name("dimension").value(dimension).name("dataVersion").value(DATA_VERSION);
        out.name("palette").beginArray();
        for (String state : palette) out.value(state);
        out.endArray().name("changes").beginArray();
        for (Row row : rows) {
            out.beginArray().value(row.x).value(row.y).value(row.z)
                    .value(row.next).value(row.expected).endArray();
        }
        out.endArray().endObject();
    }

    private static String string(JsonReader json) throws IOException {
        require(json.peek() == JsonToken.STRING, "字符串字段类型错误。");
        String text = json.nextString();
        require(!text.isEmpty() && text.length() <= MAX_COMPONENT, "方块或维度名称为空或过长。");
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
