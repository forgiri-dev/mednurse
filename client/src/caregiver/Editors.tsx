/** Medicine and contact editors. Nicknames and relation words are what she will actually say. */
import { useState, type FormEvent } from 'react';
import { api } from '../api.ts';
import type { Contact, Medicine } from './types.ts';

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

interface MedForm { name: string; nicknames: string; dose: string; times: string }
const emptyMed: MedForm = { name: '', nicknames: '', dose: '', times: '' };

export function MedicinesEditor({ medicines, token, base, onSaved }: { medicines: Medicine[]; token: string; base: string; onSaved: () => void }) {
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [form, setForm] = useState<MedForm>(emptyMed);
  const [error, setError] = useState('');

  const start = (m?: Medicine) => {
    setError('');
    setEditing(m ? m.id : 'new');
    setForm(m ? { name: m.name, nicknames: m.nicknames.join(', '), dose: m.dose, times: m.times.join(', ') } : emptyMed);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = { name: form.name, nicknames: list(form.nicknames), dose: form.dose, times: list(form.times) };
    try {
      if (editing === 'new') await api(`${base}/medicines`, { body, token });
      else await api(`${base}/medicines/${editing}`, { method: 'PUT', body, token });
      setEditing(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (m: Medicine) => {
    if (!confirm(`Remove ${m.name}? Its history stays, future reminders stop.`)) return;
    await api(`${base}/medicines/${m.id}`, { method: 'DELETE', token });
    onSaved();
  };

  return (
    <div>
      <ul className="rows">
        {medicines.map((m) => (
          <li key={m.id} className="row">
            {editing === m.id ? (
              <MedFields form={form} setForm={setForm} onSubmit={save} onCancel={() => setEditing(null)} error={error} />
            ) : (
              <>
                <div className="row-main">
                  <strong>{m.name}</strong>
                  <span className="muted">{m.dose}</span>
                  <span className="small">Says: {m.nicknames.map((n) => `“${n}”`).join(', ') || '—'}</span>
                </div>
                <div className="row-side">
                  <span className="chips">{m.times.map((t) => <span key={t} className="chip">{t}</span>)}</span>
                  <button type="button" className="btn btn-quiet" onClick={() => start(m)}>Edit</button>
                  <button type="button" className="btn btn-quiet" onClick={() => remove(m)}>Remove</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {editing === 'new'
        ? <MedFields form={form} setForm={setForm} onSubmit={save} onCancel={() => setEditing(null)} error={error} />
        : <button type="button" className="btn" onClick={() => start()}>Add medicine</button>}
    </div>
  );
}

function MedFields({ form, setForm, onSubmit, onCancel, error }: {
  form: MedForm; setForm: (f: MedForm) => void; onSubmit: (e: FormEvent) => void; onCancel: () => void; error: string;
}) {
  const field = (k: keyof MedForm, label: string, placeholder: string, hint?: string) => (
    <label className="field">
      <span>{label}</span>
      <input value={form[k]} placeholder={placeholder} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
  return (
    <form className="edit-form" onSubmit={onSubmit}>
      {field('name', 'Name', 'BP tablet')}
      {field('nicknames', 'What she calls it', 'BP ki goli, blood pressure wali', 'Comma separated. The first one is used when speaking.')}
      {field('dose', 'Dose', '1 tablet after breakfast')}
      {field('times', 'Times (24h, IST)', '08:00, 20:00')}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">Save</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

interface ContactForm { name: string; phone: string; relation_aliases: string; is_primary: boolean }

export function ContactsEditor({ contacts, token, base, onSaved }: { contacts: Contact[]; token: string; base: string; onSaved: () => void }) {
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [form, setForm] = useState<ContactForm>({ name: '', phone: '', relation_aliases: '', is_primary: false });
  const [error, setError] = useState('');

  const start = (c?: Contact) => {
    setError('');
    setEditing(c ? c.id : 'new');
    setForm(c ? { name: c.name, phone: c.phone, relation_aliases: c.relation_aliases.join(', '), is_primary: c.is_primary }
      : { name: '', phone: '', relation_aliases: '', is_primary: false });
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = { ...form, relation_aliases: list(form.relation_aliases) };
    try {
      if (editing === 'new') await api(`${base}/contacts`, { body, token });
      else await api(`${base}/contacts/${editing}`, { method: 'PUT', body, token });
      setEditing(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (c: Contact) => {
    if (!confirm(`Remove ${c.name}?`)) return;
    try {
      await api(`${base}/contacts/${c.id}`, { method: 'DELETE', token });
      onSaved();
    } catch (err) {
      alert((err as Error).message);
    }
  };

  const fields = (
    <form className="edit-form" onSubmit={save}>
      <label className="field"><span>Name</span>
        <input value={form.name} placeholder="Rahul" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label className="field"><span>Phone</span>
        <input value={form.phone} placeholder="+91 ..." inputMode="tel" onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
      <label className="field"><span>What she calls them</span>
        <input value={form.relation_aliases} placeholder="beta, bete, ladka"
          onChange={(e) => setForm({ ...form, relation_aliases: e.target.value })} />
        <small className="muted">Comma separated. "Beta ko phone lagao" will reach this person.</small></label>
      <label className="check"><input type="checkbox" checked={form.is_primary}
        onChange={(e) => setForm({ ...form, is_primary: e.target.checked })} /> Primary (called in an emergency)</label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">Save</button>
        <button type="button" className="btn btn-quiet" onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </form>
  );

  return (
    <div>
      <ul className="rows">
        {contacts.map((c) => (
          <li key={c.id} className="row">
            {editing === c.id ? fields : (
              <>
                <div className="row-main">
                  <strong>{c.name} {c.is_primary && <span className="chip chip-accent">Primary</span>}</strong>
                  <span className="muted">{c.phone}</span>
                  <span className="small">Says: {c.relation_aliases.map((a) => `“${a}”`).join(', ') || '—'}</span>
                </div>
                <div className="row-side">
                  <button type="button" className="btn btn-quiet" onClick={() => start(c)}>Edit</button>
                  <button type="button" className="btn btn-quiet" onClick={() => remove(c)}>Remove</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {editing === 'new' ? fields : <button type="button" className="btn" onClick={() => start()}>Add contact</button>}
    </div>
  );
}
