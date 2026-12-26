import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import {
  Avatar,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  ErrorState,
  Field,
  Input,
  initials,
  Notice,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemeSwitch,
  ToastProvider,
  useToast,
} from '../src';

test('a field connects its label, hint and error to the input', () => {
  render(
    <Field label="Email" hint="Use your work address." error="Enter an email address." required>
      <Input name="email" />
    </Field>,
  );
  const input = screen.getByLabelText('Email') as HTMLInputElement;
  expect(input.required).toBe(true);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  const texts = (input.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent);
  expect(texts).toEqual(['Enter an email address.', 'Use your work address.']);
});

test('a field without an error is not invalid', () => {
  render(
    <Field label="Country">
      <Select>
        <option>India</option>
      </Select>
    </Field>,
  );
  const select = screen.getByLabelText('Country');
  expect(select.hasAttribute('aria-invalid')).toBe(false);
  expect(select.hasAttribute('aria-describedby')).toBe(false);
});

test('a checkbox connects its error', async () => {
  render(<Checkbox label="I am 18 or older" error="Confirm your age." />);
  const box = screen.getByRole('checkbox', { name: 'I am 18 or older' }) as HTMLInputElement;
  expect(document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
    'Confirm your age.',
  );
  await userEvent.click(screen.getByText('I am 18 or older'));
  expect(box.checked).toBe(true);
});

test('a dialog keeps focus and gives it back on close', async () => {
  const user = userEvent.setup();
  render(
    <>
      <Dialog>
        <DialogTrigger asChild>
          <Button>Suspend Asha</Button>
        </DialogTrigger>
        <DialogContent title="Suspend Asha?" description="This ends all sessions.">
          <Field label="Reason">
            <Input />
          </Field>
          <Button>Suspend</Button>
        </DialogContent>
      </Dialog>
      <button type="button">Outside</button>
    </>,
  );
  const trigger = screen.getByRole('button', { name: 'Suspend Asha' });
  await user.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Suspend Asha?' });
  expect(document.activeElement).toBe(screen.getByLabelText('Reason'));
  for (let press = 0; press < 5; press += 1) {
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test('a pending button keeps focus but does not submit', async () => {
  const submit = vi.fn((event: SubmitEvent) => event.preventDefault());
  const click = vi.fn();
  render(
    <form onSubmit={(event) => submit(event.nativeEvent as SubmitEvent)}>
      <Button type="submit" pending onClick={click}>
        Saving
      </Button>
    </form>,
  );
  const button = screen.getByRole('button', { name: 'Saving' });
  await userEvent.click(button);
  expect(document.activeElement).toBe(button);
  expect(click).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

test('the theme switch gives the selected theme', async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(<ThemeSwitch value="system" onChange={change} />);
  await user.click(screen.getByRole('button', { name: 'Color theme' }));
  expect(
    screen.getByRole('menuitemradio', { name: 'Same as device' }).getAttribute('aria-checked'),
  ).toBe('true');
  await user.click(screen.getByRole('menuitemradio', { name: 'Night' }));
  expect(change).toHaveBeenCalledWith('night');
});

test('the arrow keys change the tab', async () => {
  const user = userEvent.setup();
  render(
    <Tabs defaultValue="one">
      <TabsList aria-label="Method">
        <TabsTrigger value="one">App code</TabsTrigger>
        <TabsTrigger value="two">Backup code</TabsTrigger>
      </TabsList>
      <TabsContent value="one">First</TabsContent>
      <TabsContent value="two">Second</TabsContent>
    </Tabs>,
  );
  await user.tab();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Backup code' }).getAttribute('aria-selected')).toBe(
    'true',
  );
  expect(screen.getByText('Second')).toBeTruthy();
});

function ShowToast() {
  const toast = useToast();
  return <Button onClick={() => toast({ title: 'Role granted' })}>Show</Button>;
}

test('a toast shows and closes', async () => {
  const user = userEvent.setup();
  render(
    <ToastProvider>
      <ShowToast />
    </ToastProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Show' }));
  await user.click(await screen.findByRole('button', { name: 'Close message' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Close message' })).toBeNull());
});

test('initials use the first and last words', () => {
  expect(initials('Asha Rao')).toBe('AR');
  expect(initials('  marco ')).toBe('M');
  expect(initials('Ana Maria de Souza')).toBe('AS');
  expect(initials('')).toBe('?');
  render(<Avatar name="Asha Rao" />);
  expect(screen.getByText('AR').getAttribute('aria-hidden')).toBe('true');
});

test('a table keeps its semantics and gives labels to the stacked layout', () => {
  render(
    <Table label="Users">
      <TableHead>
        <TableRow>
          <TableHeader>Name</TableHeader>
        </TableRow>
      </TableHead>
      <TableBody>
        <TableRow>
          <TableCell label="Name">Asha</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
  expect(screen.getByRole('table', { name: 'Users' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Asha' }).getAttribute('data-label')).toBe('Name');
});

test('problems are alerts and other notices are not', () => {
  render(
    <>
      <ErrorState title="The list did not load" />
      <Notice tone="ok" title="Saved" />
    </>,
  );
  expect(screen.getByRole('alert').textContent).toContain('The list did not load');
  expect(screen.getByRole('status').textContent).toBe('Saved');
});
