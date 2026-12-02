'use client';

import Link from 'next/link';
import type { Id } from '@zephyra/convex/_generated/dataModel';
import { Button, btnClass } from '@zephyra/ui';
import { Table, Column } from '@zephyra/ui';
import { ConfirmDialog } from '@zephyra/ui';
import { useToast } from '@zephyra/ui/providers/ToastProvider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { statusToggleClass } from '@/styles/statusToggle';
import {
  listAdminUsers,
  removeAdminUser,
  updateAdminUser,
} from '../../actions/users';
import type { AdminUser } from '../../types';
import styles from './UserList.module.css';

const LOAD_ERROR = 'Error al cargar los administradores';

interface UserListProps {
  currentUserId: Id<'adminUsers'>;
}

export const UserList = ({ currentUserId }: UserListProps) => {
  const { success, error } = useToast();

  const [users, setUsers] = useState<AdminUser[]>();
  const [loadFailed, setLoadFailed] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Only the latest request may update the list: an older response that
  // arrives late (or after unmounting) is ignored.
  const latestLoad = useRef(0);

  const loadUsers = useCallback(async () => {
    const load = ++latestLoad.current;
    const result = await listAdminUsers().catch(() => ({
      success: false as const,
      error: LOAD_ERROR,
    }));
    if (load !== latestLoad.current) return;

    setLoadFailed(!result.success);
    if (result.success) {
      setUsers(result.users);
    } else {
      error(result.error);
    }
  }, [error]);

  const discardPendingLoad = useCallback(() => {
    latestLoad.current++;
  }, []);

  useEffect(() => {
    void loadUsers();
    return discardPendingLoad;
  }, [loadUsers, discardPendingLoad]);

  const handleDelete = async () => {
    if (!deleteTarget) return;

    setDeleting(true);
    try {
      const result = await removeAdminUser(deleteTarget._id);
      if (!result.success) {
        error(result.error);
        return;
      }
      success('Usuario eliminado correctamente');
      await loadUsers();
      setDeleteTarget(null);
    } catch {
      error('Error al eliminar');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleActive = async (user: AdminUser) => {
    try {
      const result = await updateAdminUser(user._id, {
        isActive: !user.isActive,
      });
      if (!result.success) {
        error(result.error);
        return;
      }
      success(user.isActive ? 'Usuario desactivado' : 'Usuario activado');
      await loadUsers();
    } catch {
      error('Error al cambiar estado');
    }
  };

  const formatDate = (timestamp: number) => {
    return new Intl.DateTimeFormat('es-AR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(timestamp));
  };

  const columns: Column<AdminUser>[] = [
    {
      key: 'name',
      header: 'Usuario',
      render: (user) => (
        <div>
          <span className={styles.name}>{user.name}</span>
          <span className={styles.email}>{user.email}</span>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Rol',
      render: (user) => (
        <span className={`${styles.roleBadge} ${user.role === 'superadmin' ? styles.superadmin : styles.admin}`}>
          {user.role === 'superadmin' ? 'Super Admin' : 'Admin'}
        </span>
      ),
    },
    {
      key: 'isActive',
      header: 'Estado',
      render: (user) => (
        <button
          className={`${statusToggleClass()} ${user.isActive ? styles.active : styles.inactive}`}
          aria-pressed={user.isActive}
          onClick={() => handleToggleActive(user)}
          disabled={user._id === currentUserId}
          title={user._id === currentUserId ? 'No puedes cambiar tu propio estado' : undefined}
        >
          {user.isActive ? 'Activo' : 'Inactivo'}
        </button>
      ),
    },
    {
      key: 'lastLogin',
      header: 'Último acceso',
      render: (user) => (
        <span className={styles.date}>
          {user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Nunca'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      width: '120px',
      render: (user) => (
        <div className={styles.actions}>
          <Link
            href={`/admin/users/${user._id}/edit`}
            className={btnClass({ variant: 'outline', size: 'sm' })}
          >
            Editar
          </Link>
          {user._id !== currentUserId && (
            <Button
              variant="dangerSoft"
              size="sm"
              onClick={() => setDeleteTarget(user)}
            >
              Eliminar
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>Administradores</h1>
          <p className={styles.subtitle}>Gestiona los usuarios administradores del sistema</p>
        </div>
        <Link href="/admin/users/new" className={btnClass()}>
          Nuevo administrador
        </Link>
      </div>

      <Table
        columns={columns}
        data={users || []}
        keyExtractor={(user) => user._id}
        emptyMessage={loadFailed ? LOAD_ERROR : 'No hay administradores'}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Eliminar administrador"
        message={`¿Estás seguro de que deseas eliminar a "${deleteTarget?.name}"? Esta acción moverá al usuario a la papelera.`}
        confirmLabel="Eliminar"
        variant="danger"
        loading={deleting}
      />
    </div>
  );
};
