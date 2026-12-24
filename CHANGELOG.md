# Changelog

## [0.12.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.11.0...v0.12.0) (2026-12-24)


### Features

* list where a package can send data, warn about unused permissions ([#50](https://github.com/vannt-dev/mv3-remote-code-check/issues/50)) ([0b8c20d](https://github.com/vannt-dev/mv3-remote-code-check/commit/0b8c20d8718c623b75d067b6128571a4e5ffcb18))

## [0.11.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.10.0...v0.11.0) (2026-12-16)


### Features

* **user-data:** warn about user data sent over plain HTTP or put in a URL ([#46](https://github.com/vannt-dev/mv3-remote-code-check/issues/46)) ([270e060](https://github.com/vannt-dev/mv3-remote-code-check/commit/270e06038aea0e169a95b14592f1e3f40c754518))

## [0.10.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.9.0...v0.10.0) (2026-12-16)


### Features

* **obfuscation:** warn about code packed by Dean Edwards' packer ([#44](https://github.com/vannt-dev/mv3-remote-code-check/issues/44)) ([95378ed](https://github.com/vannt-dev/mv3-remote-code-check/commit/95378ede6be17c66e12c949dc233677ffb42bb12))

## [0.9.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.8.0...v0.9.0) (2026-12-10)


### Features

* warn about scripts that look obfuscated ([#39](https://github.com/vannt-dev/mv3-remote-code-check/issues/39)) ([6e46fd0](https://github.com/vannt-dev/mv3-remote-code-check/commit/6e46fd080cc4d59e8fd9a7a1d464083934070467))
* warn about zip file names with backslashes ([#38](https://github.com/vannt-dev/mv3-remote-code-check/issues/38)) ([5c4aeec](https://github.com/vannt-dev/mv3-remote-code-check/commit/5c4aeec226e48411e55a48b9add323d7debebae5))

## [0.8.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.7.0...v0.8.0) (2026-12-07)


### Features

* warn about files the manifest names that are missing or differ in case ([#36](https://github.com/vannt-dev/mv3-remote-code-check/issues/36)) ([ae27176](https://github.com/vannt-dev/mv3-remote-code-check/commit/ae27176c111d29f0567f9c922a7376e9364a589f))

## [0.7.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.6.0...v0.7.0) (2026-11-24)


### Features

* print a documented fix next to findings from known SDKs ([#28](https://github.com/vannt-dev/mv3-remote-code-check/issues/28)) ([2513f82](https://github.com/vannt-dev/mv3-remote-code-check/commit/2513f82baa46f53298f726f205bdad745929c2e3))

## [0.6.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.5.0...v0.6.0) (2026-10-31)


### Features

* name the npm package a finding came from ([#18](https://github.com/vannt-dev/mv3-remote-code-check/issues/18)) ([9abcb59](https://github.com/vannt-dev/mv3-remote-code-check/commit/9abcb59a84a70fb0cac08eb9a41ff0614df457a7))

## [0.5.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.4.0...v0.5.0) (2026-10-29)


### Features

* read settings from a config file ([#15](https://github.com/vannt-dev/mv3-remote-code-check/issues/15)) ([baff6f3](https://github.com/vannt-dev/mv3-remote-code-check/commit/baff6f33f67f617badce94cc78edc7f41941e442))

## [0.4.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.3.0...v0.4.0) (2026-10-29)


### Features

* warn about dynamic code (eval, new Function, string timers) ([#12](https://github.com/vannt-dev/mv3-remote-code-check/issues/12)) ([ae87f42](https://github.com/vannt-dev/mv3-remote-code-check/commit/ae87f42bdca19b4e48fe2b79c3f13b99f14241f1))

## [0.3.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.2.0...v0.3.0) (2026-10-28)


### Features

* **cli:** sarif output for GitHub code scanning ([#8](https://github.com/vannt-dev/mv3-remote-code-check/issues/8)) ([ae7773f](https://github.com/vannt-dev/mv3-remote-code-check/commit/ae7773f70d337afdbfd5a9acfc50c2facb4a0e0c))


### Bug Fixes

* **cli:** one JSON value for several paths, no output when a path cannot be read ([#6](https://github.com/vannt-dev/mv3-remote-code-check/issues/6)) ([9b9ca6d](https://github.com/vannt-dev/mv3-remote-code-check/commit/9b9ca6d8fd2b3f2b677ad9a8d6ce4c1f748fdf1b))

## [0.2.0](https://github.com/vannt-dev/mv3-remote-code-check/compare/v0.1.0...v0.2.0) (2026-10-22)


### Features

* rewrite in TypeScript and ship type declarations ([#2](https://github.com/vannt-dev/mv3-remote-code-check/issues/2)) ([858f246](https://github.com/vannt-dev/mv3-remote-code-check/commit/858f246394703775a6a99baa777d6c22563e09c1))

## 0.1.0 (2026-10-22)


### Features

* check a built extension for remotely hosted code ([737c07e](https://github.com/vannt-dev/mv3-remote-code-check/commit/737c07e2e2e010e27122d219803f3a725b82e2af))
