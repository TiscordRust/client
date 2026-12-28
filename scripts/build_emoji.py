"""Build the bundled color font and bilingual search index from npm assets.
Run from apps/ui with Python fonttools + pillow and the node_modules path
containing emoji-datasource-apple@16.0.0 and cldr-annotations-full@49.1.0. See public/emoji-notices.txt for image rights.
"""
import io, json, struct, sys
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.ttLib.tables.DefaultTable import DefaultTable
from PIL import Image

modules = Path(sys.argv[1])
source = modules / 'emoji-datasource-apple'
def read(path):
    return json.loads(path.read_text(encoding='utf8'))

fa = read(modules / 'cldr-annotations-full/annotations/fa/annotations.json')['annotations']['annotations']
items, images = [], {}
for entry in sorted(read(source / 'emoji.json'), key=lambda e: e['sort_order']):
    if not entry['has_img_apple']:
        continue
    for variant in [entry, *entry.get('skin_variations', {}).values()]:
        if variant['has_img_apple']:
            seq = tuple(int(c, 16) for c in variant['unified'].split('-') if c != 'FE0F')
            images[seq] = variant['image']
    if entry['category'] == 'Component':
        continue
    char = ''.join(chr(int(c, 16)) for c in entry['unified'].split('-'))
    names = fa.get(char.replace('\ufe0f', ''), {})
    tones = []
    for code in range(0x1f3fb, 0x1f400):
        tone = entry.get('skin_variations', {}).get(f'{code:X}')
        if tone and tone['has_img_apple']:
            tones.append(''.join(chr(int(c,16)) for c in tone['unified'].split('-')))
    items.append([entry['category'], char, ' '.join(entry['short_names']).replace('_',' '),
                  names.get('tts', [''])[0], ' '.join(names.get('default', [])), *tones])
Path('src/lib/emojiData.json').write_text(json.dumps(items, ensure_ascii=False, indent=None).replace('], [', '],\n[')+'\n', encoding='utf8')

# Keep ASCII with the application font. Include invisible joiners for shaping.
images = {k:v for k,v in images.items() if k[0] > 127}
points = sorted({c for seq in images for c in seq})
keys = [(c,) for c in points if (c,) not in images] + list(images)
names = {k:'g'+str(i+1) for i,k in enumerate(keys)}
order = ['.notdef', *names.values()]
fb = FontBuilder(1024, isTTF=True)
fb.setupGlyphOrder(order)
fb.setupCharacterMap({c:names[c,] for c in points})
fb.setupGlyf({name:TTGlyphPen(None).glyph() for name in order})
fb.setupHorizontalMetrics({name:(1024 if k in images else 0,0) for k,name in names.items()} | {'.notdef':(1024,0)})
fb.setupHorizontalHeader(ascent=864, descent=-160)
fb.setupNameTable({'familyName':'Tiscord Emoji','styleName':'Regular','psName':'TiscordEmoji'})
fb.setupOS2(sTypoAscender=864, sTypoDescender=-160, usWinAscent=864, usWinDescent=160)
fb.setupPost()
rules = ['sub '+' '.join(names[c,] for c in seq)+' by '+names[seq]+';' for seq in images if len(seq)>1]
addOpenTypeFeaturesFromString(fb.font,'feature ccmp {\n'+'\n'.join(rules)+'\n} ccmp;')

# OpenType CBDT format 17, one color strike. CBLC format 1 indexes variable PNG sizes.
pack = struct.pack
size, top = 48, 40
bitmap = bytearray(pack('>HH',3,0))
offsets = bytearray()
for filename in images.values():
    offsets.extend(pack('>I',len(bitmap)-4))
    with Image.open(source/'img/apple/64'/filename) as im:
        buf = io.BytesIO()
        im.convert('RGBA').resize((size,size),Image.Resampling.LANCZOS).quantize(128).save(buf,format='PNG')
    bitmap.extend(pack('>BBbbBI',size,size,0,top,size,buf.tell()))
    bitmap.extend(buf.getvalue())
offsets.extend(pack('>I',len(bitmap)-4))
start, end = len(order)-len(images), len(order)-1
index = pack('>HHIHHI',start,end,8,1,17,4)+offsets
metrics = pack('>bbBbbbbbbbbb',top,top-size,size,1,0,0,0,0,top,top-size,0,0)
location = (pack('>HHIIIII',3,0,1,56,len(index),1,0)+metrics+bytes(12)
            +pack('>HHBBBB',start,end,size,size,32,1)+index)
for tag,data in [('CBDT',bytes(bitmap)),('CBLC',location)]:
    fb.font[tag] = DefaultTable(tag)
    fb.font[tag].data = data
fb.save('src/emoji.ttf')
