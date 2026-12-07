// Verify rejected paths never reach filesystem lookup, including OS SMB paths.
import promises from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
const refuse = () => { process.stderr.write('forbids filesystem lookup\n'); throw new Error('forbids filesystem lookup') }
promises.lstat = refuse
promises.open = refuse
syncBuiltinESMExports()
