import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { KeyboardArrowDownRounded } from '@mui/icons-material';
import type { ModuleLink } from './moduleNavigation';

export function ModuleSectionNav({
  links,
  currentLabel,
  pathname,
  search,
}: {
  links: ModuleLink[];
  currentLabel: string;
  pathname: string;
  search: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => setExpanded(false), [pathname, search]);

  function close() {
    setExpanded(false);
    toggle.current?.focus();
  }

  function select(event: MouseEvent<HTMLAnchorElement>, link: ModuleLink) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0)
      return;
    if (expanded) close();
    if (pathname === '/crpt') {
      const request = new CustomEvent('znaq:crpt-section', { detail: link.to, cancelable: true });
      if (!window.dispatchEvent(request)) event.preventDefault();
    }
  }

  return (
    <nav
      className="module-sections"
      aria-label="Разделы модуля"
      onKeyDown={(event) => {
        if (expanded && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
    >
      <button
        ref={toggle}
        className="module-sections-toggle"
        type="button"
        aria-label="Разделы модуля"
        aria-describedby="current-module-section"
        aria-expanded={expanded}
        aria-controls="module-section-links"
        onClick={() => setExpanded((value) => !value)}
      >
        <span>Раздел</span>
        <strong id="current-module-section">{currentLabel}</strong>
        <KeyboardArrowDownRounded aria-hidden="true" />
      </button>
      <div id="module-section-links" className="module-section-links" data-expanded={expanded}>
        {links.map((link) => (
          <Link
            key={link.label}
            to={link.to}
            className={link.highlighted ? 'highlighted' : undefined}
            onClick={(event) => select(event, link)}
            aria-current={link.active ? 'page' : undefined}
          >
            {link.icon}
            <span>{link.label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
