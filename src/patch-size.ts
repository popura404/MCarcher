/** Retry only limit failures. Registry, conflict and read errors must stop. */
export function isPatchLimit(e:unknown){
 return e instanceof Error&&/^(生成范围较大|本次范围过大|请缩小施工选区|单包超过|方块种类超过|群系调色板超过|施工包超过 64 MiB|群系范围过大)/.test(e.message)
}
export type BundleReport=Awaited<ReturnType<typeof import('./patch-bundle').compileBundle>>
