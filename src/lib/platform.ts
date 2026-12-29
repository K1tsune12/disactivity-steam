/** Linux prototype: no tray, start at sign-in, window effects or updater there yet */
export const IS_LINUX = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)
