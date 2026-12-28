package dev.mcarcher.strata;

import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.RotatedPillarBlock;
import net.minecraft.world.level.block.SoundType;
import net.minecraft.world.level.block.state.BlockBehaviour;
import net.minecraft.world.level.material.MapColor;
import net.minecraftforge.event.BuildCreativeModeTabContentsEvent;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext;
import net.minecraftforge.registries.DeferredRegister;
import net.minecraftforge.registries.ForgeRegistries;
import net.minecraftforge.registries.RegistryObject;

/** Optional content mod. The three band normals are real, placeable block states. */
@Mod(Strata.ID)
public final class Strata {
    public static final String ID = "mcarcher_strata";
    private static final DeferredRegister<Block> ROCKS = DeferredRegister.create(ForgeRegistries.BLOCKS, ID);
    private static final DeferredRegister<Item> ITEMS = DeferredRegister.create(ForgeRegistries.ITEMS, ID);
    private static final RegistryObject<Block> STONE = ROCKS.register("banded_stone", () ->
            new RotatedPillarBlock(BlockBehaviour.Properties.of().mapColor(MapColor.TERRACOTTA_LIGHT_GRAY)
                    .requiresCorrectToolForDrops().strength(1.8F, 6F).sound(SoundType.STONE)));
    private static final RegistryObject<Item> SAMPLE = ITEMS.register("banded_stone", () ->
            new BlockItem(STONE.get(), new Item.Properties()));

    public Strata(FMLJavaModLoadingContext context) {
        var bus = context.getModEventBus();
        ROCKS.register(bus);
        ITEMS.register(bus);
        bus.addListener(Strata::naturalBlocks);
    }

    private static void naturalBlocks(BuildCreativeModeTabContentsEvent event) {
        if (event.getTabKey() == CreativeModeTabs.NATURAL_BLOCKS) event.accept(SAMPLE.get());
    }
}
