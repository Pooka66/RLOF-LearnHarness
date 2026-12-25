# Third-Party Licenses & Copyright Notice

This repository's original source code (`src/`, `scripts/`, `tests/`, `manifest.json`) is licensed under the **MIT License** (see [LICENSE](./LICENSE)).

This plugin contains **no code, binaries, shaders, or SDK files from Live2D Inc.** (no `live2dcubismcore.min.js` and no `CubismWebFramework`). No copyrighted Live2D character models (`.moc3`, textures, motions, or expressions) are included in this repository. Users supply their own models locally in accordance with each model creator's terms.

## Bundled / Referenced Third-Party Components

### 1. Mochi2D (`vendor/mochi2d/`)
- **Upstream**: <https://github.com/waifucave/mochi2d> (v0.24.1, clean-room TypeScript + WebGL2 runtime)
- **Copyright**: Copyright (c) 2026 Mochi2D contributors
- **License**: MIT License (see [vendor/mochi2d/LICENSE](./vendor/mochi2d/LICENSE) and [vendor/mochi2d/THIRD_PARTY_NOTICES.md](./vendor/mochi2d/THIRD_PARTY_NOTICES.md))
- **Sub-notices**:
  - `vendor/mochi2d/src/core/math/libm32.ts` includes TypeScript ports of float32 trigonometric routines (`atan2f`, `atanf`, `sinf`, `cosf`) from `musl` (MIT License) / FreeBSD `msun` (Sun Microsystems permissive math notice).
- **Patent Notice**: As noted by Mochi2D upstream, the MIT License grants copyright permissions and does not include an express patent license; users and redistributors are responsible for evaluating any third-party patent considerations in their jurisdiction.

### 2. `fflate`
- **Upstream**: <https://github.com/101arrowz/fflate>
- **License**: MIT License

### 3. LearnHarness Plugin API (`learnharness-plugin-api`)
- **Host Application**: LearnHarness (<https://github.com/amosblomqvist/learnharness>), licensed under `AGPL-3.0-only`.
- **Notice**: Used only via compile-time TypeScript type definitions (`.sdk/`, excluded from Git via `.gitignore`). No LearnHarness source code is vendored in this repository.
