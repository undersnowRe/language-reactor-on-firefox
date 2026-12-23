import html.entities, json
from pathlib import Path
table = {k[:-1]:v.replace('\xa0',' ') for k,v in html.entities.html5.items() if k.endswith(';')}
Path('entities.js').write_bytes(('// HTML named character references from Python html.entities.html5\n'
    'globalThis.__rlEntities = Object.freeze(Object.assign(Object.create(null), ' +
    json.dumps(table,indent=2,sort_keys=True) + '));\n').encode())
