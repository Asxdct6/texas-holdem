# The display face

Titles, buttons, figures and card ranks. Everything else, the names people type included, is set in
the device's own fonts. Both files are cut down to what the site shows, to stay small:

| File | Holds | Cut from |
| --- | --- | --- |
| `round-figures.woff2` | Latin letters and figures | [Fredoka](https://github.com/google/fonts/tree/main/ofl/fredoka) at width 75, weight 700 |
| `round-heavy.woff2` | the Chinese in `characters.txt` | [Resource Han Rounded CN](https://github.com/CyanoHao/Resource-Han-Rounded) at its heaviest |

A character that is missing shows in the device's own font: readable, but it looks out of place in a
title. To add some, put them in `characters.txt`, unpack `RHR-CFF2-CN-1.910.7z` from the releases of
Resource Han Rounded and run

    pip install fonttools brotli
    python3 scripts/fonts/cut.py ResourceHanRoundedCN-VF.otf

The figures were cut once, from `Fredoka[wdth,wght].ttf`:

    fonttools varLib.instancer Fredoka.ttf wdth=75 wght=700 -o fredoka-75.ttf
    pyftsubset fredoka-75.ttf --unicodes=U+0020-007E,U+00B7,U+00D7,U+2013,U+2014 \
      --no-hinting --flavor=woff2 --output-file=round-figures.woff2

Both fonts are under the SIL Open Font License 1.1, see `OFL.txt`.
