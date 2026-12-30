import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Btn, digits, Err, Input, Note } from './ui';
import { errorText, post, secure } from '../lib/api';

export function ForgotPin({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState(''); const [password, setPassword] = useState(''); const [pin, setPin] = useState('');
  const start = useMutation({ mutationFn: () => post('/api/security/pin/forgot', {}) });
  const reset = useMutation({ mutationFn: () => secure('POST', '/api/security/pin/reset', { code, password, pin }, true), onSuccess: onDone });
  if (!start.isSuccess) return <div className="flex flex-col gap-3"><Note>We will email you a code. You will also need your account password. Withdrawals pause for a short safety period afterwards.</Note><Err>{start.isError && errorText(start.error)}</Err><Btn tone="acc" busy={start.isPending} onClick={() => start.mutate()}>Email me a code</Btn></div>;
  return <div className="flex flex-col gap-3">
    <Input label="Code from your email" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} />
    <Input label="Account password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
    <Input label="New PIN (4–6 digits)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
    <Err>{reset.isError && errorText(reset.error)}</Err><Btn tone="acc" busy={reset.isPending} disabled={code.length !== 6 || password.length < 10 || pin.length < 4} onClick={() => reset.mutate()}>Reset PIN</Btn></div>;
}
