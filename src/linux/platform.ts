declare const __LINUX__: boolean

/** Decided when the app is built (see vite.config.ts), so the Windows build has no Linux
 *  code in it, and the other way around */
export const IS_LINUX = __LINUX__
