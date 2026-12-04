// config.h for the emscripten (wasm) build of libmecab — hand-written
// replacement for autoconf config.h. Upstream sources are untouched.
// Intentionally NOT defined:
//   HAVE_MMAP   -> Mmap<T> falls back to read() into heap (src/mmap.h)
//   HAVE_ICONV  -> Iconv becomes a charset pass-through (src/iconv_utils.cpp);
//                  dictionaries are used in their native utf8 form
//   HAVE_ZLIB_H, HAVE_TLS_KEYWORD, HAVE_ATOMIC_OPS, HAVE_PTHREAD_H
#ifndef MECAB_WASM_CONFIG_H
#define MECAB_WASM_CONFIG_H
#define HAVE_UNISTD_H 1
#define HAVE_FCNTL_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_SYS_STAT_H 1
#define HAVE_STRING_H 1
#define HAVE_STRERROR 1
#define HAVE_GETENV 1
#define HAVE_STDINT_H 1
#define HAVE_DIRENT_H 1
#define HAVE_UNSIGNED_LONG_LONG_INT 1
#define PACKAGE "mecab"
#define VERSION "0.996"
#endif
