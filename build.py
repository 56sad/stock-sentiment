#!/usr/bin/env python3
"""把 core.js / app.js 内联进 template.html，产出自包含的 index.html。"""
import pathlib

here = pathlib.Path(__file__).parent
tpl = (here / 'template.html').read_text(encoding='utf-8')
core = (here / 'core.js').read_text(encoding='utf-8')
app = (here / 'app.js').read_text(encoding='utf-8')
out = tpl.replace('/*__CORE_JS__*/', core).replace('/*__APP_JS__*/', app)
assert '__CORE_JS__' not in out and '__APP_JS__' not in out
(here / 'index.html').write_text(out, encoding='utf-8')
print('built index.html', len(out), 'bytes')
