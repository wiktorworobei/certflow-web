(() => {
  'use strict';

  const tabs = document.getElementById('scenario-tabs');
  const panel = document.getElementById('scenario-panel');
  if (!tabs || !panel) return;

  const steps = [
    {
      module: 'crm',
      label: 'CRM',
      title: 'От заявки к сделке',
      description: 'Покупатель запрашивает поставку моторного масла «Север М-5». Менеджер заводит сделку и передаёт задачу специалисту по сертификации.',
      actions: [
        'Проверить реквизиты покупателя по ИНН и сохранить результат в CRM.',
        'Зафиксировать этап сделки, плановую дату и ответственного.',
      ],
      recordType: 'Карточка сделки',
      recordTitle: 'Поставка «Север М-5»',
      status: 'В работе',
      facts: [
        ['Партия', '240 канистр'],
        ['Контрагент', 'Реквизиты проверены'],
        ['Задача', 'Подготовить декларацию'],
      ],
      handoff: 'Специалист открывает дело для этой продукции.',
    },
    {
      module: 'certification',
      label: 'Сертификация',
      title: 'От данных продукции к декларации',
      description: 'Специалист собирает дело по моторному маслу. В карточке хранятся сведения о заявителе, изготовителе и подтверждающие документы.',
      actions: [
        'Заполнить характеристики товара, классификаторы и сведения об участниках.',
        'Приложить протокол испытаний и подготовить черновик для кабинета ФГИС.',
      ],
      recordType: 'Дело декларации',
      recordTitle: 'Моторное масло «Север М-5»',
      status: 'Черновик готов',
      facts: [
        ['Продукция', 'Моторное масло'],
        ['Доказательства', 'Протокол испытаний'],
        ['Передача', 'Черновик для ФГИС'],
      ],
      handoff: 'После регистрации реквизиты декларации можно указать в карточке товара.',
    },
    {
      module: 'marking',
      label: 'Маркировка',
      title: 'От карточки товара к кодам партии',
      description: 'Специалист работает с Национальным каталогом и СУЗ через ЗNAK.CRPT. Связи с декларацией и состав партии сохраняются в ЗNAK.',
      actions: [
        'Найти карточку по GTIN и связать товар с декларацией.',
        'Получить коды в СУЗ, подтвердить фактическое нанесение и сохранить состав партии.',
      ],
      recordType: 'Журнал партий',
      recordTitle: 'Партия «Север М-5»',
      status: 'Состав сохранён',
      facts: [
        ['Товар', 'Карточка по GTIN'],
        ['Состав', '240 кодов на канистры'],
        ['Основание', 'Связанная декларация'],
      ],
      handoff: 'Кладовщик использует подтверждённый состав при приёмке.',
    },
    {
      module: 'logistics',
      label: 'Логистика',
      title: 'От приёмки к отгрузке',
      description: 'Кладовщик принимает маркированную партию и сканирует коды при сборке отгрузки. Остатки обновляются после проведения операции.',
      actions: [
        'Связать складскую операцию с партией маркировки и декларацией.',
        'Провести отгрузку и открыть инвойс с количеством по GTIN.',
      ],
      recordType: 'Складская операция',
      recordTitle: 'Отгрузка «Север М-5»',
      status: 'Проведена',
      facts: [
        ['Поступило', '240 канистр'],
        ['Отгружено', '180 канистр'],
        ['Осталось', '60 канистр'],
      ],
      handoff: 'Менеджер связывает отгрузку со сделкой и открывает УПД.',
    },
    {
      module: 'edo',
      label: 'ФНС и ЭДО',
      title: 'От отгрузки к передаче УПД',
      description: 'УПД открывается из сделки. Менеджер загружает готовый XML титула продавца и откреплённую подпись для передачи через Диадок.',
      actions: [
        'Проверить реквизиты отправителя, покупателя и выбранный контур.',
        'Передать документ оператору и отслеживать результат в журнале.',
      ],
      recordType: 'Реестр УПД',
      recordTitle: 'УПД по отгрузке «Север М-5»',
      status: 'Готов к передаче',
      facts: [
        ['Основание', 'Сделка CRM'],
        ['Файлы', 'XML титула и подпись'],
        ['Оператор', 'Контур.Диадок'],
      ],
      handoffLabel: 'В результате',
      handoff: 'Из сделки можно открыть отгрузку и связанный УПД.',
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
