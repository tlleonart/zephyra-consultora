'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Id } from '@zephyra/convex/_generated/dataModel';
import { getAdminUser } from '@/features/users/actions/users';
import type { AdminUser } from '@/features/users/types';
import { UserForm } from '@/features/users/components/UserForm';
import { Skeleton } from '@zephyra/ui';

const LOAD_ERROR = 'Error al cargar el administrador';

interface EditUserContentProps {
  id: string;
  currentUserId: string;
}

export function EditUserContent({ id, currentUserId }: EditUserContentProps) {
  const router = useRouter();

  const [user, setUser] = useState<AdminUser>();
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    // A response for another id, or after unmounting, is ignored.
    let ignore = false;
    setUser(undefined);
    setLoadError('');

    const loadUser = async () => {
      const result = await getAdminUser(id).catch(() => ({
        success: false as const,
        error: LOAD_ERROR,
      }));
      if (ignore) return;

      if (!result.success) {
        setLoadError(result.error);
      } else if (result.user) {
        setUser(result.user);
      } else {
        router.push('/admin/users');
      }
    };
    void loadUser();

    return () => {
      ignore = true;
    };
  }, [id, router]);

  if (loadError) {
    return <p role="alert">{loadError}</p>;
  }

  if (!user) {
    return (
      <div style={{ maxWidth: '600px' }}>
        <Skeleton height={400} variant="rectangular" />
      </div>
    );
  }

  return (
    <UserForm
      mode="edit"
      currentUserId={currentUserId as Id<'adminUsers'>}
      initialData={{
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
      }}
    />
  );
}
