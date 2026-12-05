function expectedChange(before, after, action, target) {
  const label = (name) => name?.trim().replace(/(?:…|\.\.\.)$/, '').trim().toLowerCase();
  const count = (screen, name) => screen.elements.filter((el) => el.role !== 'password' &&
    (label(el.name) === label(name) || (el.role === 'cell' && label(el.name?.replace(/\. Folder$/, '')) === label(name)))).length;
  const { appears, disappears, value } = action.expect || {};
  if (appears && (count(after, appears) > count(before, appears) ||
      (after.popup && label(after.title) === label(appears) && before.title !== after.title))) return `${appears} appeared`;
  if (disappears && count(after, disappears) < count(before, disappears)) return `${disappears} closed`;
  if (value && after.elements.some((el) => el.name === value.name && el.role !== 'password' && el.value === value.equals) &&
      !before.elements.some((el) => el.name === value.name && el.value === value.equals)) return `${value.name || 'The box'} now has the expected value`;

  if (action.type === 'click' && ['save', 'save as'].includes(label(target?.name)) && after.popup &&
      after.title !== before.title && after.elements.some((el) => el.role === 'textbox' && label(el.name) === 'name') &&
      after.elements.some((el) => el.role === 'button' && label(el.name) === 'save')) return 'The save dialog opened';

  if (action.type === 'click' && label(target?.name) === 'save' && before.popup && !after.popup) {
    const name = before.elements.find((el) => el.role === 'textbox' && label(el.name) === 'name')?.value?.split(/[\\/]/).at(-1);
    if (name && (after.title === name || after.title?.startsWith(`${name} (`)) &&
        after.elements.some((el) => el.role === 'label' && el.name === name)) return 'The saved document is open';
  }

  if (action.type === 'click' && label(target?.name) === 'create') {
    const isFolderName = (el) => el.role === 'textbox' && label(el.name) === 'folder name';
    const name = before.elements.find(isFolderName)?.value;
    const isNewFolder = (el) => el.role === 'cell' && label(el.name?.replace(/\. Folder$/, '')) === label(name);
    if (name && !after.elements.some(isFolderName) && !before.elements.some(isNewFolder) &&
        after.elements.some(isNewFolder)) return 'The new folder appeared';
  }

  if (action.type === 'click' && target?.role === 'menuitem' &&
      !after.elements.some((el) => el.role === 'menuitem' && label(el.name) === label(target.name)) &&
      after.elements.some((el) => el.role === 'label' && label(el.name) === label(target.name)) &&
      after.elements.some((el) => el.role === 'textbox' && !before.elements.some((previous) =>
        previous.role === 'textbox' && previous.name === el.name))) return `${target.name} opened a form`;

  const candidates = after.elements.filter((el) => target && el.role === target.role && el.name === target.name);
  const control = candidates.length === 1 ? candidates[0] : candidates.find((el) => el.x === target.x && el.y === target.y);
  if (action.type === 'type' && target?.role !== 'password' && control?.value === action.text && target?.value !== action.text) return 'The box contains the expected text';
  if (action.type !== 'click' || !target) return null;
  if (control && ['checkbox', 'radio', 'switch'].includes(target.role) && control.value !== target.value) return 'The control changed its checked state';
  if (control?.expanded && !target.expanded) return 'The control opened';
  if (control?.selected && !target.selected) return 'The control is selected';
  const display = (screen) => screen.elements.find((el) => el.role === 'textbox' && el.value)?.value || '';
  if (target.name === '=' && /calculator/i.test(before.app || '')) {
    const expression = /^(-?\d+(?:\.\d+)?)\s*([×÷+−])\s*(-?\d+(?:\.\d+)?)$/.exec(display(before));
    if (expression) {
      const [, left, operator, right] = expression;
      const a = Number(left), b = Number(right);
      const expected = { '×': a * b, '÷': a / b, '+': a + b, '−': a - b }[operator];
      const result = display(after);
      if (Number.isFinite(expected) && result && result !== display(before) && Number(result.replace('−', '-')) === expected)
        return 'The calculator shows the result';
    }
  }
  if (/^[0-9×÷+−]$/.test(target.name) && /calculator/i.test(before.app || '')) {
    if (display(after) === (display(before) === '0' ? '' : display(before)) + target.name) return 'The calculator display contains the new key';
  }
  return null;
}
module.exports = { expectedChange };
