import { chartStyleOptions, readChartStyle, type ChartStyle } from './chart-styles';
import { onLocaleChange, t } from './i18n';

export function bindChartStyleControl(select: HTMLSelectElement, change: (style: ChartStyle) => void) {
  const selected = readChartStyle(select.value);
  const options = chartStyleOptions.map(({ value, label }) => ({ option: new Option('', value), label }));
  select.dataset.i18nIgnore = '';
  select.replaceChildren(...options.map(({ option }) => option));
  select.value = selected;

  function localize() {
    for (const { option, label } of options) option.textContent = t(label);
  }

  const selectStyle = () => change(readChartStyle(select.value));
  localize();
  const stopLocale = onLocaleChange(localize);
  select.addEventListener('change', selectStyle);
  return () => {
    stopLocale();
    select.removeEventListener('change', selectStyle);
  };
}
