import { useState } from 'react';
import { api, Field } from '../lib.jsx';

export default function Auth({ onDone }) {
  const [signup, setSignup] = useState(location.pathname === '/criar-conta');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api('POST', signup ? '/signup' : '/login', Object.fromEntries(new FormData(e.target))); await onDone(); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return <div className="auth">
    <section className="auth-art">
      <div className="logo"><img src="/icon.svg" alt="" width="36" height="36" />Prosa</div>
      <h1>Um número de WhatsApp.<br />A equipe inteira respondendo.</h1>
      <div className="auth-talk" aria-hidden>
        <p className="b in">Oi! A encomenda sai hoje?</p>
        <p className="b out"><b>Robô</b>Chamando o setor de entregas.</p>
        <p className="b out"><b>Carla, Entregas</b>Sai sim! Já está com o motorista.</p>
      </div>
    </section>
    <section className="auth-form"><form onSubmit={submit}>
      <h2>{signup ? 'Criar conta' : 'Entrar'}</h2>
      {signup && <><Field label="Seu nome"><input name="name" required maxLength={80} autoComplete="name" /></Field><Field label="Nome da empresa"><input name="company" required maxLength={80} autoComplete="organization" /></Field></>}
      <Field label="E-mail"><input name="email" type="email" required autoComplete="username" /></Field>
      <Field label="Senha" hint={signup ? 'Pelo menos 8 caracteres.' : undefined}><input name="password" type="password" required minLength={signup ? 8 : 1} autoComplete={signup ? 'new-password' : 'current-password'} /></Field>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn primary big" disabled={busy}>{signup ? 'Criar conta' : 'Entrar'}</button>
      <p className="switch">{signup ? 'Já tem conta?' : 'Ainda não tem conta?'} <button type="button" className="link" onClick={() => { setSignup(!signup); setErr(''); }}>{signup ? 'Entrar' : 'Criar conta'}</button></p>
      {!signup && <small>Esqueceu a senha? Peça uma nova ao administrador da sua empresa.</small>}
    </form></section>
  </div>;
}
