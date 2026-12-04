#include <cstdio>
#include "mecab.h"
int main() {
  MeCab::Tagger *t = MeCab::Tagger::create("--dicdir=/dic/unidic-lite --rcfile=/mecabrc");
  printf("tagger=%p err=[%s]\n", (void*)t, t ? "" : MeCab::getLastError());
  if (t) {
    printf("%s", t->parse("すもももももももものうち"));
    delete t;
  }
  return t ? 0 : 1;
}
