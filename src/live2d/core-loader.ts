/**
 * Runtime readiness check for the built-in MIT Mochi2D WebGL2 engine.
 *
 * Unlike earlier Cubism SDK builds, no external Live2D binary or script tag
 * needs to be loaded at runtime. Export names are preserved for compatibility
 * with existing callers.
 */

let webgl2Checked = false;
let webgl2Supported = false;

function checkWebGL2Available(): boolean {
	if (webgl2Checked) return webgl2Supported;
	if (typeof document === "undefined") return false;
	try {
		const probe = document.createElement("canvas");
		const gl = probe.getContext("webgl2");
		webgl2Supported = Boolean(gl);
		webgl2Checked = true;
		return webgl2Supported;
	} catch {
		webgl2Checked = true;
		webgl2Supported = false;
		return false;
	}
}

export function isCubismCoreReady(): boolean {
	return checkWebGL2Available();
}

export async function ensureCubismCore(): Promise<void> {
	if (typeof document === "undefined") {
		throw new Error("Live2D rendering requires a browser document with WebGL2 support.");
	}
	if (!checkWebGL2Available()) {
		throw new Error("WebGL2 is not available in this environment. Live2D rendering requires WebGL2.");
	}
}
