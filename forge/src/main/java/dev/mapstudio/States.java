package dev.mapstudio;

import com.google.gson.stream.JsonWriter;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraftforge.registries.ForgeRegistries;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;

import static dev.mapstudio.Patch.require;

final class States {
    private States() { }

    static ResourceLocation key(String id) {
        require(id.indexOf(':') > 0 && !id.endsWith(":"), "需要完整命名空间和方块或维度名。");
        ResourceLocation key = ResourceLocation.tryParse(id);
        require(key != null && key.toString().equals(id), "无效的资源标识符。");
        return key;
    }

    static BlockState parse(String input) {
        int bracket = input.indexOf('[');
        String id = bracket == -1 ? input : input.substring(0, bracket);
        ResourceLocation key = key(id);
        require(ForgeRegistries.BLOCKS.containsKey(key), "游戏没有注册方块 " + key + "。请检查模组。");
        Block block = ForgeRegistries.BLOCKS.getValue(key);
        require(block != null, "方块未加载 " + key);
        BlockState state = block.defaultBlockState();
        if (bracket < 0) return state;
        require(bracket < input.length() - 2 && input.endsWith("]"), "方块属性格式错误 " + id);
        Set<String> seen = new HashSet<>();
        for (String pair : input.substring(bracket + 1, input.length() - 1).split(",", -1)) {
            int equals = pair.indexOf('=');
            require(equals > 0 && equals < pair.length() - 1, "方块属性格式错误 " + id);
            String prop = pair.substring(0, equals);
            Property<?> property = block.getStateDefinition().getProperty(prop);
            require(property != null && seen.add(prop), "未知或重复的属性 " + id + "[" + prop + "]");
            state = assign(state, property, pair.substring(equals + 1), id);
        }
        return state;
    }

    private static <T extends Comparable<T>> BlockState assign(BlockState state, Property<T> property, String text, String id) {
        T value = property.getValue(text).orElseThrow(() -> new IllegalArgumentException("属性值错误 "
                + id + "[" + property.getName() + "=" + text + "]"));
        return state.setValue(property, value);
    }

    private static <T extends Comparable<T>> String entry(BlockState state, Property<T> p) {
        return p.getName() + "=" + p.getName(state.getValue(p));
    }

    private static <T extends Comparable<T>> List<String> allowed(Property<T> p) {
        return p.getPossibleValues().stream().map(p::getName).sorted().toList();
    }

    static String name(BlockState state) {
        ResourceLocation id = ForgeRegistries.BLOCKS.getKey(state.getBlock());
        require(id != null, "当前世界中有未注册的方块，无法生成安全回退包。");
        if (state.getProperties().isEmpty()) return id.toString();
        String props = state.getProperties().stream().map(p -> entry(state, p)).sorted().collect(Collectors.joining(","));
        return id + "[" + props + "]";
    }

    record Description(String id, String defaultState, boolean blockEntity, Map<String, List<String>> properties) { }

    static Description describe(Block block) {
        BlockState state = block.defaultBlockState();
        String id = ForgeRegistries.BLOCKS.getKey(block).toString();
        Map<String, List<String>> props = new TreeMap<>();
        for (Property<?> p : state.getProperties()) props.put(p.getName(), allowed(p));
        return new Description(id, name(state), state.hasBlockEntity(), props);
    }

    static void writeCatalog(JsonWriter out, List<Description> blocks) throws IOException {
        ArrayList<Description> sorted = new ArrayList<>(blocks);
        sorted.sort(Comparator.comparing(Description::id));
        out.beginObject().name("format").value("mc-map-catalog-1")
                .name("minecraft").value("1.20.1").name("dataVersion").value(Patch.DATA_VERSION)
                .name("blocks").beginArray();
        for (Description item : sorted) {
            out.beginObject().name("id").value(item.id)
                    .name("defaultState").value(item.defaultState)
                    .name("blockEntity").value(item.blockEntity)
                    .name("properties").beginObject();
            for (var property : item.properties.entrySet()) {
                out.name(property.getKey()).beginArray();
                for (String allowed : property.getValue()) out.value(allowed);
                out.endArray();
            }
            out.endObject().endObject();
        }
        out.endArray().endObject();
    }
}
