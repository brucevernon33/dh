import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { serverApi } from '@/lib/api';
import { formatTime } from '@/lib/text';
import { AssistantForm } from './assistant-form';

export const metadata: Metadata = { title: 'Assistant' };

export default async function AdminAssistantPage() {
  const { refusal } = await adminGate('assistant.update', true);
  if (refusal) return refusal;
  const settings = (await (await serverApi()).admin.assistant.get()).data;
  const { current } = settings;
  return (
    <>
      <AdminHead
        title="Assistant"
        intro="The assistant writes drafts of needs and changes questions into filters. It gets no contact data."
      />
      <DataPanel>
        <div className="py-5">
          <p className="mb-5 text-muted">
            {current
              ? `${current.updatedByName ?? 'A superadmin'} changed the setting. ${formatTime(current.createdAt)} UTC`
              : 'The assistant has no setting. Thus, it is off.'}
          </p>
          <AssistantForm settings={settings} />
        </div>
      </DataPanel>
    </>
  );
}
