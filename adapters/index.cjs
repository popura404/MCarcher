'use strict'

// Baseline for tools that bundle the renderer in memory without a host.
// Real sessions use the directory snapshot, including newly installed files.
module.exports=[
 require('./yuushya.adapter.json'),
 require('./doomsday-decoration.adapter.json')
]
