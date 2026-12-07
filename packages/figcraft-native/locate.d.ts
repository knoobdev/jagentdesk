/** Path of this OS/arch's prebuilt module. Throws with `code` `FIGCRAFT_UNSUPPORTED_PLATFORM` or
 * `FIGCRAFT_NATIVE_MISSING`. Never loads the module. */
export declare function locate(): string;
export declare const TARGETS: ReadonlySet<string>;
