export const SITE_CSS = `
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0}
.site-root{--page-bg:#fff;--surface:#fff;--ink:#111;--muted:#555;--accent:#222;--accent-ink:#fff;--content-width:1120px;--base-size:16px;--heading-ratio:1.35;--line-height:1.55;--section-gap:88px;--section-padding:64px;--component-padding:20px;--radius:16px;--border-width:1px;--shadow:none;min-height:100vh;background:var(--page-bg);color:var(--ink);font-family:var(--font);font-size:var(--base-size);line-height:var(--line-height);font-weight:var(--font-weight,400)}
.site-root a{color:inherit;text-decoration:none}
.site-wrap{width:min(calc(100% - 48px),var(--content-width));margin-inline:auto}
.site-header{padding:24px 0;border-bottom:var(--border-width) solid color-mix(in srgb,var(--ink) 15%,transparent)}
.site-nav{display:flex;align-items:center;justify-content:space-between;gap:28px}
.site-brand{font-size:.88em;font-weight:700;letter-spacing:.12em}
.site-links{display:flex;align-items:center;gap:26px;color:var(--muted);font-size:.9em}
.site-links a:hover{text-decoration:underline;text-underline-offset:4px}
.site-header.site-centered .site-nav{flex-direction:column;gap:18px}
.site-hero{padding-block:var(--section-padding);display:grid;grid-template-columns:1fr 1fr;gap:54px;align-items:center}
.site-hero.site-centered{display:flex;flex-direction:column;text-align:center;max-width:880px;margin-inline:auto}
.site-eyebrow{color:var(--muted);font-size:.82em;letter-spacing:.1em;text-transform:uppercase;margin:0 0 18px}
.site-hero h1{font-size:clamp(2.5em,6vw,calc(var(--base-size)*var(--heading-ratio)*3.4));line-height:1.05;letter-spacing:-.045em;margin:0;max-width:13ch}
.site-hero.site-centered h1{max-width:18ch}
.site-lede{color:var(--muted);font-size:1.08em;max-width:44ch;margin:22px 0 0}
.site-hero.site-centered .site-lede{margin-inline:auto}
.site-actions{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-top:30px}
.site-hero.site-centered .site-actions{justify-content:center}
.site-button{display:inline-flex;align-items:center;justify-content:center;padding:var(--component-padding) calc(var(--component-padding)*1.35);border:var(--border-width) solid var(--accent);border-radius:var(--radius);font-weight:600;line-height:1.1;transition:transform .16s ease,background .16s ease}
.site-button:hover{transform:translateY(-2px)}
.site-button.solid,.site-button.pill{background:var(--accent);color:var(--accent-ink)}
.site-button.pill{border-radius:999px}
.site-button.outline{background:transparent}
.site-stamp{min-height:280px;border-radius:calc(var(--radius)*1.3);background:var(--surface);border:var(--border-width) solid color-mix(in srgb,var(--ink) 18%,transparent);box-shadow:var(--shadow);display:grid;place-items:center;position:relative;overflow:hidden}
.site-stamp:before{content:'';position:absolute;inset:0;background:radial-gradient(circle at 20% 25%,color-mix(in srgb,var(--accent) 28%,transparent) 0 18%,transparent 19%),linear-gradient(140deg,transparent 45%,color-mix(in srgb,var(--accent) 15%,transparent) 46% 70%,transparent 71%)}
.site-stamp-mark{position:relative;width:156px;height:156px;border:1px solid color-mix(in srgb,var(--ink) 38%,transparent);border-radius:50%;display:grid;place-items:center;transform:rotate(-9deg)}
.site-stamp-mark:before,.site-stamp-mark:after{content:'';position:absolute;width:58%;height:58%;border:1px solid var(--accent);border-radius:50% 42% 48% 46%;transform:rotate(32deg)}
.site-stamp-mark:after{width:34%;height:34%;border-radius:48% 50% 42% 50%;transform:rotate(-24deg);background:color-mix(in srgb,var(--accent) 20%,transparent)}
.site-section{padding-block:var(--section-gap)}
.site-section h2{font-size:clamp(1.7em,3.2vw,calc(var(--base-size)*var(--heading-ratio)*1.65));line-height:1.12;letter-spacing:-.035em;margin:0 0 34px;max-width:22ch}
.site-features{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
.site-features.list{grid-template-columns:1fr}
.site-feature{padding:var(--component-padding);border:var(--border-width) solid color-mix(in srgb,var(--ink) 17%,transparent);border-radius:var(--radius);background:var(--surface);box-shadow:var(--shadow)}
.site-feature.filled{border:0}
.site-feature.minimal{border-color:transparent;border-top-color:color-mix(in srgb,var(--ink) 22%,transparent);border-radius:0;box-shadow:none}
.site-feature h3{font-size:1.06em;margin:0 0 12px}
.site-feature p,.site-approach p,.site-cta p{color:var(--muted);margin:0}
.site-feature p{font-size:.94em}
.site-approach{display:grid;grid-template-columns:.7fr 1fr;gap:52px;align-items:start;border-top:var(--border-width) solid color-mix(in srgb,var(--ink) 18%,transparent)}
.site-approach h2{margin:0}
.site-approach p{font-size:1.08em;max-width:55ch}
.site-cta{margin-block:var(--section-gap);padding:calc(var(--section-padding)*.8);background:var(--surface);border:var(--border-width) solid color-mix(in srgb,var(--ink) 16%,transparent);border-radius:var(--radius);box-shadow:var(--shadow);display:flex;align-items:center;justify-content:space-between;gap:30px}
.site-cta.inline{background:transparent;border-inline:0;border-radius:0;box-shadow:none;padding-inline:0}
.site-cta h2{margin:0 0 12px}
.site-cta p{max-width:50ch}
.site-footer{padding:30px 0 42px;border-top:var(--border-width) solid color-mix(in srgb,var(--ink) 18%,transparent);color:var(--muted);font-size:.88em}
.site-footer.columns{display:flex;justify-content:space-between;gap:20px}
.site-footer.compact{text-align:center}
@media(max-width:720px){.site-wrap{width:min(calc(100% - 32px),var(--content-width))}.site-links{gap:9px 13px;font-size:.78em;justify-content:center;flex-wrap:wrap}.site-hero{grid-template-columns:1fr;gap:28px;padding-block:52px}.site-stamp{min-height:190px}.site-features{grid-template-columns:1fr}.site-approach{grid-template-columns:1fr;gap:18px}.site-cta{align-items:flex-start;flex-direction:column;padding:26px}.site-footer.columns{flex-direction:column}.site-header{padding:18px 0}.site-nav{gap:14px;flex-wrap:wrap;justify-content:center}.site-brand{white-space:nowrap}}
`;

export const FONT_STACKS: Record<'system-sans' | 'system-serif' | 'system-mono', string> = {
  'system-sans': 'Arial, Helvetica, sans-serif',
  'system-serif': "Georgia, 'Times New Roman', serif",
  'system-mono': "ui-monospace, 'SFMono-Regular', Consolas, monospace",
};
