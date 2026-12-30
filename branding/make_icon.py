# Station Tycoon's icon: a red locomotive head-on under a station clock, on marigold.
import cairosvg

BG = "#F4B942"

def art(scale=1.0, mono=False, bg_scene=True):
    s = scale
    X = lambda v: 512 + (v - 512) * s
    W = lambda v: v * s
    p = []
    body = "#ffffff" if mono else "#C0392B"
    trim = BG if mono else "#F4D03F"
    glass = BG if mono else "#2C3E50"
    if bg_scene and not mono:
        p.append(f'<rect x="0" y="{X(800)}" width="1024" height="{W(300)}" fill="#D5CCBB"/>')
        p.append(f'<rect x="0" y="{X(790)}" width="1024" height="{W(20)}" fill="#E67E22"/>')
    # rails
    if not mono:
        p.append(f'<path d="M{X(380)} {X(1024)} L{X(452)} {X(850)} M{X(644)} {X(1024)} L{X(572)} {X(850)}" stroke="#7f8c8d" stroke-width="{W(22)}"/>')
    # clock above
    p.append(f'<circle cx="{X(512)}" cy="{X(205)}" r="{W(105)}" fill="{"#ffffff" if mono else "#FFFDF7"}" stroke="{"#ffffff" if mono else "#2C3E50"}" stroke-width="{W(18)}"/>')
    if not mono:
        p.append(f'<path d="M{X(512)} {X(205)} L{X(512)} {X(135)} M{X(512)} {X(205)} L{X(562)} {X(232)}" stroke="#2C3E50" stroke-width="{W(16)}" stroke-linecap="round"/>')
    # locomotive head-on
    p.append(f'<path d="M{X(300)} {X(880)} L{X(300)} {X(470)} Q{X(300)} {X(350)} {X(420)} {X(340)} L{X(604)} {X(340)} Q{X(724)} {X(350)} {X(724)} {X(470)} L{X(724)} {X(880)} Z" fill="{body}"/>')
    p.append(f'<rect x="{X(340)}" y="{X(400)}" width="{W(150)}" height="{W(120)}" rx="{W(18)}" fill="{glass}"/>')
    p.append(f'<rect x="{X(534)}" y="{X(400)}" width="{W(150)}" height="{W(120)}" rx="{W(18)}" fill="{glass}"/>')
    p.append(f'<rect x="{X(300)}" y="{X(580)}" width="{W(424)}" height="{W(46)}" fill="{trim}"/>')
    p.append(f'<circle cx="{X(512)}" cy="{X(700)}" r="{W(48)}" fill="{trim}"/>')
    p.append(f'<rect x="{X(330)}" y="{X(820)}" width="{W(110)}" height="{W(46)}" rx="{W(12)}" fill="{glass}"/><rect x="{X(584)}" y="{X(820)}" width="{W(110)}" height="{W(46)}" rx="{W(12)}" fill="{glass}"/>')
    return "".join(p)

def svg(body, bg=None):
    b = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{b}{body}</svg>'

files = {"icon.svg": svg(art(1.0), BG), "icon-fg.svg": svg(art(0.64, bg_scene=False)), "icon-bg.svg": svg("", BG), "icon-mono.svg": svg(art(0.64, mono=True, bg_scene=False))}
for name, content in files.items():
    open(name, "w").write(content)
    cairosvg.svg2png(bytestring=content.encode(), write_to=name.replace(".svg", ".png"), output_width=1024, output_height=1024)
cairosvg.svg2png(bytestring=files["icon.svg"].encode(), write_to="play-icon-512.png", output_width=512, output_height=512)
print("ok")
