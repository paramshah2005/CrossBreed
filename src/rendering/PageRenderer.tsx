import type { CSSProperties, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ContentBrief, Genome } from '../domain/schema.js';
import { FONT_STACKS, SITE_CSS } from './siteCss.js';

type PageVars = CSSProperties & Record<`--${string}`, string | number>;

export function pageStyle(genome: Genome): PageVars {
  const fonts = FONT_STACKS[genome.typography.fontId];
  const shadows = { none: 'none', soft: '0 18px 50px rgba(20, 25, 25, .08)', hard: '7px 7px 0 rgba(20, 25, 25, .24)' };
  const densityScale = genome.spacing.density === 'compact' ? 0.86 : genome.spacing.density === 'airy' ? 1.12 : 1;
  return {
    '--page-bg': genome.palette.background,
    '--surface': genome.palette.surface,
    '--ink': genome.palette.text,
    '--muted': genome.palette.mutedText,
    '--accent': genome.palette.accent,
    '--accent-ink': genome.palette.accentText,
    '--content-width': `${genome.layout.contentWidth}px`,
    '--base-size': `${genome.typography.baseSize}px`,
    '--heading-ratio': genome.typography.headingRatio,
    '--line-height': genome.typography.lineHeight,
    '--section-gap': `${Math.round(genome.spacing.sectionGap * densityScale)}px`,
    '--section-padding': `${Math.round(genome.spacing.sectionPadding * densityScale)}px`,
    '--component-padding': `${genome.spacing.componentPadding}px`,
    '--radius': `${genome.components.radius}px`,
    '--border-width': `${genome.components.borderWidth}px`,
    '--shadow': shadows[genome.components.shadow],
    '--font': fonts,
    '--font-weight': genome.typography.weight === 'regular' ? 400 : genome.typography.weight === 'medium' ? 500 : 700,
  };
}

function CtaLink({ className, href, children }: { className: string; href: string; children: ReactNode }) {
  return <a className={`site-button ${className}`} href={href}>{children}</a>;
}

export function PageRenderer({ content, genome }: { content: ContentBrief; genome: Genome }) {
  return (
    <div className="site-root" style={pageStyle(genome)}>
      <style>{SITE_CSS}</style>
      <header className={`site-header site-${genome.layout.headerVariant}`}>
        <div className="site-wrap site-nav">
          <a className="site-brand" href="#top" aria-label={`${content.brand}, home`}>{content.brand}</a>
          <nav className="site-links" aria-label="Main navigation">
            {content.navItems.map((item) => <a key={`${item.label}-${item.target}`} href={`#${item.target}`}>{item.label}</a>)}
          </nav>
        </div>
      </header>
      <main id="top">
        <section className={`site-wrap site-hero site-${genome.layout.heroVariant}`}>
          <div>
            {content.eyebrow && <p className="site-eyebrow">{content.eyebrow}</p>}
            <h1>{content.headline}</h1>
            <p className="site-lede">{content.subhead}</p>
            <div className="site-actions">
              <CtaLink className={genome.components.buttonVariant} href="#approach">{content.primaryCta}</CtaLink>
              {content.secondaryCta && <CtaLink className="outline" href="#features">{content.secondaryCta}</CtaLink>}
            </div>
          </div>
          {genome.layout.heroVariant === 'split' && <div className="site-stamp" role="img" aria-label="Decorative abstract shapes in the selected color palette"><div className="site-stamp-mark" aria-hidden="true" /> </div>}
        </section>
        <section className="site-wrap site-section" id="features">
          <h2>{content.featuresHeading}</h2>
          <div className={`site-features ${genome.layout.featuresVariant}`}>
            {content.features.map((feature, index) => (
              <article className={`site-feature ${genome.components.cardVariant}`} key={feature.title}>
                <h3><span aria-hidden="true">0{index + 1} / </span>{feature.title}</h3>
                <p>{feature.body}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="site-wrap site-section site-approach" id="approach">
          <h2>{content.approachHeading}</h2>
          <p>{content.approachBody}</p>
        </section>
        <section className={`site-wrap site-cta ${genome.layout.ctaVariant}`} id="contact">
          <div><h2>{content.ctaHeading}</h2><p>{content.ctaBody}</p></div>
          <CtaLink className={genome.components.buttonVariant} href="#approach">{content.primaryCta}</CtaLink>
        </section>
      </main>
      <footer className={`site-wrap site-footer ${genome.layout.footerVariant}`}>
        <span>{content.brand}</span><span>{content.footerText}</span>
      </footer>
    </div>
  );
}

export function renderPageDocument(content: ContentBrief, genome: Genome): string {
  const markup = renderToStaticMarkup(<PageRenderer content={content} genome={genome} />);
  const title = content.title.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body>${markup}</body></html>`;
}
