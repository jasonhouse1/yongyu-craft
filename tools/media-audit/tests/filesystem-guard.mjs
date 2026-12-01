import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
const refuse = () => { process.stderr.write('forbids filesystem lookup\n'); throw new Error('forbids filesystem lookup') }
for (const key of ['lstat','realpath','open','opendir']) fs[key] = refuse
syncBuiltinESMExports()
