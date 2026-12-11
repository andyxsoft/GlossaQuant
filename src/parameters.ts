import { pineCandleSources, type PineInput, type PineInputValue } from './pine';
import { getLocale, onLocaleChange } from './i18n';

const colorPattern = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
let colorFieldId = 0;

export function createParameterField(input: PineInput, useNumericStep = false, displayTitle = (title: string) => title) {
  const label = document.createElement('label');
  const title = document.createElement('span');
  const choices: readonly PineInputValue[] | undefined = input.options?.length ? input.options
    : input.type === 'source' ? pineCandleSources : undefined;
  let control: HTMLInputElement | HTMLSelectElement;
  let swatch: HTMLInputElement | undefined;
  if (choices) {
    const picker = document.createElement('select');
    choices.forEach((item, index) => picker.add(new Option(String(item), String(index))));
    picker.required = true;
    control = picker;
  } else {
    const field = document.createElement('input');
    if (input.type === 'bool') field.type = 'checkbox';
    else if (input.type === 'time') {
      field.type = 'datetime-local';
      field.step = '0.001';
      field.required = true;
    } else if (input.type === 'color') {
      field.type = 'text';
      field.pattern = colorPattern.source;
      field.placeholder = '#2962FF';
      field.required = true;
      field.spellcheck = false;
      swatch = document.createElement('input');
      swatch.type = 'color';
      swatch.dataset.pineColorSwatch = '';
    } else if (input.type === 'string' || input.type === 'timeframe' || input.type === 'session') field.type = 'text';
    else {
      field.type = 'number';
      const step = useNumericStep && input.step !== undefined && Number.isFinite(input.step) && input.step > 0 ? input.step : undefined;
      field.step = step === undefined ? input.type === 'int' ? '1' : 'any' : String(step);
      field.required = true;
      if (input.min !== undefined) field.min = String(input.min);
      if (input.max !== undefined) field.max = String(input.max);
    }
    control = field;
  }
  if (input.tooltip) {
    label.title = input.tooltip;
    control.setAttribute('aria-description', input.tooltip);
  }

  function localize() {
    const utcLabel = getLocale() === 'en' ? ' (UTC)' : '（UTC）';
    const name = displayTitle(input.title);
    title.textContent = input.type === 'time' ? `${name}${utcLabel}` : name;
    swatch?.setAttribute('aria-label', `${getLocale() === 'en' ? 'Pick color' : '选择颜色'} · ${name}`);
  }

  function updateSwatch() {
    if (swatch && colorPattern.test(control.value)) swatch.value = control.value.slice(0, 7);
  }

  function write(value: PineInputValue) {
    if (control instanceof HTMLSelectElement) control.selectedIndex = choices?.indexOf(value) ?? -1;
    else if (input.type === 'bool') control.checked = Boolean(value);
    else if (input.type === 'time') {
      const date = new Date(Number(value));
      control.value = Number.isFinite(date.getTime()) ? date.toISOString().slice(0, -1) : '';
    } else control.value = String(value);
    updateSwatch();
  }

  function read(): PineInputValue | undefined {
    if (control instanceof HTMLSelectElement) return choices?.[control.selectedIndex];
    if (input.type === 'bool') return control.checked;
    if (input.type === 'color') return colorPattern.test(control.value) ? control.value : undefined;
    if (control.type === 'text') return control.value;
    const value = input.type === 'time' ? Date.parse(`${control.value}Z`) : control.valueAsNumber;
    if (!Number.isFinite(value) || (input.type === 'int' && !Number.isInteger(value))
      || (input.min !== undefined && value < input.min) || (input.max !== undefined && value > input.max)) return;
    return value;
  }

  localize();
  write(input.value);
  label.append(title);
  let row: HTMLElement = label;
  if (swatch) {
    const picker = swatch;
    control.id = `pine-color-value-${++colorFieldId}`;
    label.htmlFor = control.id;
    row = document.createElement('div');
    row.className = 'pine-color-field';
    const controls = document.createElement('div');
    controls.className = 'pine-color-controls';
    controls.append(picker, control);
    row.append(label, controls);
    const updateHex = () => {
      const suffix = colorPattern.test(control.value) ? control.value.slice(7) : '';
      const value = picker.value + suffix;
      if (control.value === value) return;
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
    };
    picker.addEventListener('input', updateHex);
    picker.addEventListener('change', updateHex);
    control.addEventListener('input', updateSwatch);
  } else label.append(control);
  return { input, label, row, control, swatch, localize, write, read };
}

export function createParameterControls(apply: (inputs: Record<string, PineInputValue>) => void) {
  const details = document.querySelector<HTMLDetailsElement>('#pine-inputs')!;
  const form = document.querySelector<HTMLFormElement>('#pine-input-form')!;
  const fields = document.querySelector('#pine-input-fields')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset-inputs')!;
  const submit = document.querySelector<HTMLButtonElement>('#apply-inputs')!;
  let controls: ReturnType<typeof createParameterField>[] = [];
  let current: PineInput[] | undefined;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const overrides: Record<string, PineInputValue> = {};
    for (const { input, read } of controls) {
      const value = read();
      if (value !== undefined && value !== input.defaultValue) overrides[input.id] = value;
    }
    apply(overrides);
  });
  reset.addEventListener('click', () => apply({}));
  onLocaleChange(() => { for (const field of controls) field.localize(); });

  return function update(inputs: PineInput[] | undefined, disabled: boolean) {
    details.hidden = !inputs?.length;
    if (inputs !== current) {
      current = inputs;
      controls = (inputs ?? []).map((input) => createParameterField(input));
      fields.replaceChildren(...controls.map(({ row }) => row));
    }
    for (const { control, swatch } of controls) {
      control.disabled = disabled;
      if (swatch) swatch.disabled = disabled;
    }
    reset.disabled = disabled;
    submit.disabled = disabled;
  };
}
