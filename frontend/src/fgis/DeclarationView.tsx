import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, FileText, LockKeyhole, X } from 'lucide-react';
import { cardHeader, cardSections, type ViewSection, type ViewTab } from './cardSections';
import type { Card } from './registryData';
import './declaration-view.css';

interface Props {
  card: Card;
  row?: Card;
  onClose: () => void;
  actions?: ReactNode;
  titleId?: string;
}

function TabStrip({
  label,
  titles,
  selected,
  select,
  panelId,
}: {
  label: string;
  titles: string[];
  selected: number;
  select: (index: number) => void;
  panelId: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [edges, setEdges] = useState({ left: true, right: false });
  function checkEdges() {
    const el = ref.current!;
    setEdges({
      left: el.scrollLeft <= 1,
      right: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
    });
  }
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => {
      const available = el.parentElement!.clientWidth;
      const required = Array.from(el.children).reduce(
        (sum, item) => sum + item.getBoundingClientRect().width,
        0,
      );
      setOverflow(required > available + 1);
      checkEdges();
    });
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [titles.length]);
  useLayoutEffect(() => {
    const el = ref.current!;
    const active = el.children[selected] as HTMLElement;
    const distance = active.offsetLeft - el.scrollLeft;
    if (distance < 0 || distance + active.offsetWidth > el.clientWidth)
      el.scrollLeft = active.offsetLeft - Math.max(0, (el.clientWidth - active.offsetWidth) / 2);
    checkEdges();
  }, [selected, overflow]);
  function arrow(left: boolean) {
    const name = left ? 'Прокрутить вкладки влево' : 'Прокрутить вкладки вправо';
    return (
      overflow && (
        <button
          type="button"
          className="fv-arrow"
          aria-label={name}
          title={name}
          disabled={left ? edges.left : edges.right}
          onClick={() => {
            const el = ref.current!;
            el.scrollBy({ left: (left ? -1 : 1) * el.clientWidth * 0.75, behavior: 'smooth' });
          }}
        >
          {left ? <ChevronLeft /> : <ChevronRight />}
        </button>
      )
    );
  }
  return (
    <div className="fv-strip">
      {arrow(true)}
      <div role="tablist" aria-label={label} className="fv-tabs" ref={ref} onScroll={checkEdges}>
        {titles.map((title, i) => (
          <button
            type="button"
            role="tab"
            key={title}
            id={panelId + '-tab-' + i}
            aria-controls={panelId}
            tabIndex={i === selected ? 0 : -1}
            aria-selected={i === selected}
            onClick={() => select(i)}
            onKeyDown={(event) => {
              let next;
              switch (event.key) {
                case 'Home':
                  next = 0;
                  break;
                case 'End':
                  next = titles.length - 1;
                  break;
                case 'ArrowRight':
                  next = (i + 1) % titles.length;
                  break;
                case 'ArrowLeft':
                  next = (i + titles.length - 1) % titles.length;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              select(next);
              (ref.current!.children[next] as HTMLElement).focus({ preventScroll: true });
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {arrow(false)}
    </div>
  );
}

function Fields({
  section,
  single = false,
  main = false,
}: {
  section: ViewSection;
  single?: boolean;
  main?: boolean;
}) {
  const { rows, table } = section;
  return (
    <>
      {rows.length > 0 && (
        <dl className={'fv-fields' + (single ? ' fv-single' : '')}>
          {rows.map(([key, value], index) => (
            <div key={index} className={main && index === 2 ? 'fv-wide' : undefined}>
              <dt>{key}</dt>
              <dd>{value || <span className="fv-empty">—</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      {table && (
        <div className="fv-table">
          <table aria-label={section.title || 'Сведения декларации'}>
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.length ? (
                table.rows.map((cells, i) => (
                  <tr key={i}>
                    {cells.map((value, j) => (
                      <td key={j}>{value || '—'}</td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={table.columns.length} className="fv-empty">
                    Нет записей
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!table && !rows.length && <div className="fv-none">{section.empty || 'Нет данных'}</div>}
    </>
  );
}

function RecordList({ sections, history = false }: { sections: ViewSection[]; history?: boolean }) {
  const [current, choose] = useState(0);
  const section = sections[current];
  return (
    <div className="fv-split">
      <div className="fv-entries" role="group" aria-label="Записи раздела">
        {sections.map((entry, index) => (
          <button
            key={index}
            type="button"
            aria-pressed={current === index}
            onClick={() => choose(index)}
          >
            {entry.title || 'Запись ' + (index + 1)}
          </button>
        ))}
      </div>
      <div className="fv-record" key={current}>
        <Fields section={section} single={history} />
      </div>
    </div>
  );
}

function Contents({ tab }: { tab: ViewTab }) {
  const [index, setIndex] = useState(0);
  const id = useId();
  const groups = Array.from(
    new Set(tab.sections.flatMap((section) => (section.group ? [section.group] : []))),
  );
  if (groups.length) {
    return (
      <>
        <TabStrip
          label="Виды документов"
          titles={groups}
          selected={index}
          select={setIndex}
          panelId={id}
        />
        <div role="tabpanel" id={id} aria-labelledby={id + '-tab-' + index}>
          <RecordList
            key={index}
            sections={tab.sections.filter((s) => s.group === groups[index])}
          />
        </div>
      </>
    );
  }
  if ((tab.id === 'history' || tab.id === 'status') && tab.sections.some((s) => s.title)) {
    return <RecordList sections={tab.sections} history={tab.id === 'history'} />;
  }
  return tab.sections.map((section, i) => {
    const fields = (
      <Fields
        section={section}
        main={tab.id === 'main'}
        single={tab.id === 'customs' || tab.id === 'history'}
      />
    );
    return section.title ? (
      <details key={i} className="fv-section" open>
        <summary>
          {section.title}
          <ChevronDown />
        </summary>
        {fields}
      </details>
    ) : (
      <div key={i}>{fields}</div>
    );
  });
}

function Viewer({ card, row, onClose, actions, titleId }: Props) {
  const tabs = useMemo(() => cardSections(card, row), [card, row]);
  const info = cardHeader(card, row);
  const [index, setIndex] = useState(0);
  const [source, showSource] = useState(false);
  const id = useId();
  const tab = tabs[index];
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scroll.current!.scrollTop = 0;
  }, [index]);
  return (
    <div className="fv-card">
      <div className="fv-head">
        <div className="fv-identity">
          <div className="fv-title">
            <FileText />
            <h2 id={titleId}>Декларация ФГИС · ID {info.id}</h2>
            {info.status && <span className="fv-status">{info.status}</span>}
          </div>
          <button
            type="button"
            className="fv-close"
            aria-label="Закрыть"
            title="Закрыть"
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        <div className="fv-summary">
          <div className="fv-number">
            <strong>{info.number || info.temp || 'Без номера'}</strong>
            {info.registered && <span>от {info.registered}</span>}
            {info.expires && <span>действует до {info.expires}</span>}
          </div>
          {actions && <div className="fv-actions">{actions}</div>}
        </div>
        <div className="fv-meta">
          {info.number && info.temp && (
            <div>
              <span>Временный номер</span> {info.temp}
            </div>
          )}
          <div title={info.applicant}>
            <span>Заявитель</span> {info.applicant || '—'}
          </div>
          <div title={info.product}>
            <span>Продукция</span> {info.product || '—'}
          </div>
        </div>
        {card.block === true && (
          <div className="fv-lock">
            <LockKeyhole />
            Карточка заблокирована во ФГИС и доступна только для просмотра.
          </div>
        )}
      </div>
      <TabStrip
        label="Разделы декларации"
        titles={tabs.map((t) => t.title)}
        selected={index}
        select={setIndex}
        panelId={id}
      />
      <div className="fv-scroll" ref={scroll}>
        <div
          className="fv-panel"
          role="tabpanel"
          id={id}
          tabIndex={0}
          aria-labelledby={id + '-tab-' + index}
        >
          <Contents key={tab.id} tab={tab} />
        </div>
        <details className="fv-json" onToggle={(event) => showSource(event.currentTarget.open)}>
          <summary>JSON декларации</summary>
          {source && <pre>{JSON.stringify(card, null, 2)}</pre>}
        </details>
      </div>
    </div>
  );
}
export function DeclarationView(props: Props) {
  return <Viewer key={String(props.card.idDeclaration ?? props.card.id)} {...props} />;
}
