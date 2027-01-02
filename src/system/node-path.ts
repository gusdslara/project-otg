import { basename } from 'node:path'

/**
 * Where this Node.js is. In the Termux of the Play Store, and where Android does not let an app run its own files, each program is opened by the
 * linker of the system: Node.js then thinks that it is the linker, and what it opens by process.execPath does not start. Termux writes down the
 * real path. Imported first by main.ts, so that everything after it reads the right one.
 */
export const nodePath = (told: string, env: NodeJS.ProcessEnv): string => /^linker(64)?$/.test(basename(told)) && env.TERMUX_EXEC__PROC_SELF_EXE || told

process.execPath = nodePath(process.execPath, process.env)
