package dev.mapstudio;

import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.Holder;
import net.minecraft.core.RegistryAccess;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.flag.FeatureFlagSet;
import net.minecraft.world.level.BlockGetter;
import net.minecraft.world.level.ColorResolver;
import net.minecraft.world.level.LevelReader;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Fallable;
import net.minecraft.world.level.block.GameMasterBlock;
import net.minecraft.world.level.block.LeavesBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.border.WorldBorder;
import net.minecraft.world.level.chunk.ChunkStatus;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.lighting.LevelLightEngine;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.level.material.Fluids;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.shapes.VoxelShape;

import java.util.List;

/** Exact-state observations. The planner must still check contiguous support in the target world. */
record Physics(boolean support, boolean replaceable, boolean walkThrough, boolean gravity,
               boolean fluid, boolean attached, boolean blockEntity, boolean paintable) {
    static Physics probe(BlockState state) {
        var air = AirSite.INSTANCE;
        var pos = BlockPos.ZERO;
        boolean entity = state.hasBlockEntity();
        boolean fluid = !state.getFluidState().isEmpty();
        boolean gravity = state.getBlock() instanceof Fallable;
        boolean attached = !state.canSurvive(air, pos);
        boolean paintable = !entity && !(state.getBlock() instanceof GameMasterBlock);
        boolean support = paintable && !attached && !fluid && !(state.getBlock() instanceof LeavesBlock)
                && state.isFaceSturdy(air, pos, Direction.UP) && state.isCollisionShapeFullBlock(air, pos);
        return new Physics(support, state.canBeReplaced(), !fluid && !entity && state.getCollisionShape(air, pos).isEmpty(),
                gravity, fluid, attached, entity, paintable);
    }

    // Probe survival in air. Never load a chunk or consult a player's level
    // to export the catalogue. A context-dependent state is left unknown.
    @SuppressWarnings("deprecation") // LevelReader still requires hasChunk in 1.20.1.
    private enum AirSite implements LevelReader {
        INSTANCE;
        @Override public BlockState getBlockState(BlockPos at) { return Blocks.AIR.defaultBlockState(); }
        @Override public FluidState getFluidState(BlockPos at) { return Fluids.EMPTY.defaultFluidState(); }
        @Override public BlockEntity getBlockEntity(BlockPos at) { return null; }
        @Override public boolean hasChunk(int x, int z) { return false; }
        @Override public boolean isClientSide() { return false; }
        @Override public int getHeight() { return 384; }
        @Override public int getMinBuildHeight() { return -64; }
        @Override public int getSeaLevel() { return 63; }
        @Override public int getHeight(Heightmap.Types type, int x, int z) { return -64; }
        @Override public BlockGetter getChunkForCollisions(int x, int z) { return this; }
        @Override public List<VoxelShape> getEntityCollisions(Entity e, AABB area) { return List.of(); }
        @Override public net.minecraft.world.level.chunk.ChunkAccess getChunk(int x, int z, ChunkStatus status, boolean load) { throw unavailable(); }
        @Override public int getSkyDarken() { throw unavailable(); }
        @Override public BiomeManager getBiomeManager() { throw unavailable(); }
        @Override public Holder<Biome> getUncachedNoiseBiome(int x, int y, int z) { throw unavailable(); }
        @Override public DimensionType dimensionType() { throw unavailable(); }
        @Override public RegistryAccess registryAccess() { throw unavailable(); }
        @Override public FeatureFlagSet enabledFeatures() { throw unavailable(); }
        @Override public float getShade(Direction d, boolean shade) { throw unavailable(); }
        @Override public LevelLightEngine getLightEngine() { throw unavailable(); }
        @Override public int getBlockTint(BlockPos at, ColorResolver resolver) { throw unavailable(); }
        @Override public WorldBorder getWorldBorder() { throw unavailable(); }
        private UnsupportedOperationException unavailable() { return new UnsupportedOperationException(); }
    }
}
