(() => {
  'use strict';

  const tabs = document.getElementById('scenario-tabs');
  const panel = document.getElementById('scenario-panel');
  if (!tabs || !panel) return;

  const steps = [
    {
      module: 'crm',
      label: 'CRM',
      title: 'Заявка превращается в план работы',
      description: 'Покупатель заказывает моторное масло «Север М-5». Менеджер собирает сведения в карточке сделки, чтобы команда видела договорённости и сроки.',
      actions: [
        'Проверка реквизитов сохраняется в карточке покупателя.',
        'У следующей задачи есть ответственный и срок.',
      ],
      recordType: 'Карточка сделки',
      recordTitle: 'Поставка «Север М-5»',
      status: 'В работе',
      facts: [
        ['Партия', '240 канистр'],
        ['Контрагент', 'Реквизиты проверены'],
        ['Задача', 'Подготовить декларацию'],
      ],
      handoff: 'Специалист берёт в работу декларацию.',
    },
    {
      module: 'certification',
      label: 'Сертификация',
      title: 'Всё для декларации в одном деле',
      description: 'Специалист открывает дело «Север М-5» и видит, какие документы уже собраны для подготовки декларации.',
      actions: [
        'Сведения о товаре и изготовителе хранятся рядом с протоколом.',
        'Черновик можно перенести в личный кабинет Росаккредитации.',
      ],
      recordType: 'Дело по товару',
      recordTitle: 'Моторное масло «Север М-5»',
      status: 'Черновик готов',
      facts: [
        ['Продукция', 'Моторное масло'],
        ['Документ', 'Протокол испытаний'],
        ['Передача', 'Подготовлен к переносу'],
      ],
      handoff: 'После регистрации декларацию можно связать с карточкой товара.',
    },
    {
      module: 'marking',
      label: 'Маркировка',
      title: 'Партия готова к приёмке',
      description: 'Специалист получает коды в «Честном знаке» и фиксирует, на какие канистры их нанесли. У склада есть список кодов для сверки при приёмке.',
      actions: [
        'Карточка товара связана с декларацией.',
        'В журнале видно, какие коды входят в партию.',
      ],
      recordType: 'Журнал партий',
      recordTitle: 'Партия «Север М-5»',
      status: 'Состав сохранён',
      facts: [
        ['Товар', 'Моторное масло'],
        ['Состав', '240 кодов'],
        ['Основание', 'Связанная декларация'],
      ],
      handoff: 'Кладовщик принимает партию на склад.',
    },
    {
      module: 'logistics',
      label: 'Логистика',
      title: 'Видно, что отгружено и что осталось',
      description: 'Кладовщик сканирует канистры при сборке заказа. После проведения отгрузки остаток обновляется в ЗNAK.',
      actions: [
        'В отгрузке виден состав поставки.',
        'По проведённой отгрузке можно подготовить инвойс.',
      ],
      recordType: 'Складская операция',
      recordTitle: 'Отгрузка «Север М-5»',
      status: 'Проведена',
      facts: [
        ['Поступило', '240 канистр'],
        ['Отгружено', '180 канистр'],
        ['Осталось', '60 канистр'],
      ],
      handoff: 'Менеджер связывает отгрузку со сделкой.',
    },
    {
      module: 'edo',
      label: 'ФНС и ЭДО',
      title: 'Документы на отгрузку рядом со сделкой',
      description: 'Из сделки менеджер открывает универсальный передаточный документ (УПД), добавляет готовый файл и подпись. УПД остаётся под рукой вместе с отгрузкой.',
      actions: [
        'Перед отправкой проверяются реквизиты сторон.',
        'Документ можно передать через Контур.Диадок.',
      ],
      recordType: 'Реестр УПД',
      recordTitle: 'УПД по отгрузке «Север М-5»',
      status: 'Готов к передаче',
      facts: [
        ['Основание', 'Сделка CRM'],
        ['Файлы', 'Документ и подпись'],
        ['Оператор', 'Контур.Диадок'],
      ],
      handoffLabel: 'В результате',
      handoff: 'Результат передачи можно проверить в журнале.',
    },
  ];

  tabs.setAttribute('role', 'tablist');
  panel.setAttribute('role', 'tabpanel');
  panel.tabIndex = 0;
  panel.innerHTML = `
    <div class="scenario-content"></div>
    <div class="scenario-controls">
      <button type="button" class="scenario-prev">Назад</button>
      <button type="button" class="scenario-next">Следующий этап</button>
    </div>
  `;

  const content = panel.querySelector('.scenario-content');
  const previous = panel.querySelector('.scenario-prev');
  const next = panel.querySelector('.scenario-next');
  const tabButtons = steps.map((step, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `scenario-tab-${step.module}`;
    button.className = 'scenario-tab';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    button.innerHTML = `
      <span class="scenario-tab-number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
      <span class="scenario-tab-label">${step.label}</span>
    `;
    button.addEventListener('click', () => showStep(index));
    return button;
  });
  tabs.replaceChildren(...tabButtons);

  let activeIndex = 0;

  function showStep(index, focusTab = false) {
    activeIndex = index;
    const step = steps[index];

    tabButtons.forEach((button, buttonIndex) => {
      const selected = index === buttonIndex;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });

    panel.dataset.module = step.module;
    panel.setAttribute('aria-labelledby', tabButtons[index].id);
    content.innerHTML = `
      <div class="scenario-copy">
        <p class="scenario-kicker">Этап ${index + 1} из ${steps.length}</p>
        <h3>${step.title}</h3>
        <p class="scenario-description">${step.description}</p>
        <ul class="scenario-actions">${step.actions.map((action) => `<li>${action}</li>`).join('')}</ul>
      </div>
      <div class="scenario-record">
        <div class="scenario-record-header">
          <div>
            <p class="scenario-record-type">${step.recordType}</p>
            <h4>${step.recordTitle}</h4>
          </div>
          <span class="scenario-status">${step.status}</span>
        </div>
        <dl class="scenario-facts">
          ${step.facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}
        </dl>
        <div class="scenario-next-step">
          <span class="scenario-next-label">${step.handoffLabel ?? 'Дальше'}</span>
          <span>${step.handoff}</span>
        </div>
      </div>
    `;

    previous.disabled = index === 0;
    next.disabled = index === steps.length - 1;
    if (focusTab) tabButtons[index].focus();
  }

  tabs.addEventListener('keydown', (event) => {
    if (!tabButtons.includes(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;

    const last = steps.length - 1;
    let index;
    switch (event.key) {
      case 'ArrowLeft': index = activeIndex === 0 ? last : activeIndex - 1; break;
      case 'ArrowRight': index = activeIndex === last ? 0 : activeIndex + 1; break;
      case 'Home': index = 0; break;
      case 'End': index = last; break;
      default: return;
    }

    event.preventDefault();
    showStep(index, true);
  });

  previous.addEventListener('click', () => showStep(activeIndex - 1, true));
  next.addEventListener('click', () => showStep(activeIndex + 1, true));
  showStep(0);
})();
