'use strict'

// Run before importing host modules. Workers and spawned stdio servers inherit
// this profile, while tests can still opt in to their own separate fixtures.
// Keep explicit test inputs (resource JARs, Forge world, catalog, JDK) intact.
const path=require('node:path')
const {tmpdir}=require('node:os')
const {randomUUID}=require('node:crypto')

for(const key of Object.keys(process.env)){
 if(/^(?:APPDATA|MAP_STUDIO_PROFILE|STUDIO_TEST_HOME|MCARCHER_(?:PACK_HOME|PACK_DIR|ADAPTER_DIR|SKILLS|WORKSPACE))$/i.test(key))
  delete process.env[key]
}
// Reads of an absent home load only the checked-in packs. No directory or
// profile is created, and this path is never taken from a project workspace.
process.env.APPDATA=path.resolve(tmpdir(),'mcarcher-test-'+randomUUID())
process.env.MCARCHER_PACK_HOME=path.join(process.env.APPDATA,'MCarcher')
