import type { Metadata } from 'next';
import { AuthFrame } from '@/components/auth-frame';
import { ForgotForm } from './forgot-form';

export const metadata: Metadata = { title: 'Set a new password' };

export default function ForgotPasswordPage() {
  return (
    <AuthFrame title="Forgot your password?" intro="We send you a link to set a new password.">
      <ForgotForm />
    </AuthFrame>
  );
}
