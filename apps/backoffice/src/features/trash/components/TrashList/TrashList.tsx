'use client';

import { Button } from '@zephyra/ui';
import { Card, CardHeader, CardContent } from '@zephyra/ui';
import { ConfirmDialog } from '@zephyra/ui';
import { useToast } from '@zephyra/ui/providers/ToastProvider';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteTrashItem,
  listTrash,
  restoreTrashItem,
} from '../../actions/trash';
import type { EntityType, TrashItem } from '../../types';
import styles from './TrashList.module.css';

const LOAD_ERROR = 'Error al cargar la papelera';

const ENTITY_LABELS: Record<EntityType, string> = {
  blogPosts: 'Artículos del blog',
  teamMembers: 'Miembros del equipo',
  projects: 'Proyectos',
  services: 'Servicios',
  clients: 'Clientes',
  alliances: 'Alianzas',
  adminUsers: 'Administradores',
};

const ENTITY_ICONS: Record<EntityType, string> = {
  blogPosts: 'article',
  teamMembers: 'person',
  projects: 'work',
  services: 'build',
  clients: 'business',
  alliances: 'handshake',
  adminUsers: 'admin_panel_settings',
};

export const TrashList = () => {
  const { success, error } = useToast();

  const [trashItems, setTrashItems] = useState<TrashItem[]>();
  const [loadFailed, setLoadFailed] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<TrashItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);

  // Only the latest request may update the list: an older response that
  // arrives late (or after unmounting) is ignored.
  const latestLoad = useRef(0);

  const loadItems = useCallback(async () => {
    const load = ++latestLoad.current;
    const result = await listTrash().catch(() => ({
      success: false as const,
      error: LOAD_ERROR,
    }));
    if (load !== latestLoad.current) return;

    setLoadFailed(!result.success);
    if (result.success) {
      setTrashItems(result.items);
    } else {
      error(result.error);
    }
  }, [error]);

  const discardPendingLoad = useCallback(() => {
    latestLoad.current++;
  }, []);

  useEffect(() => {
    void loadItems();
    return discardPendingLoad;
  }, [loadItems, discardPendingLoad]);

  const handleRestore = async (item: TrashItem) => {
    setRestoring(item._id);
    try {
      const result = await restoreTrashItem(item.entityType, item._id);
      if (!result.success) {
        error(result.error);
        return;
      }
      success(`"${item.name}" restaurado correctamente`);
      await loadItems();
    } catch {
      error('Error al restaurar');
    } finally {
      setRestoring(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!deleteTarget) return;

    setDeleting(true);
    try {
      const result = await deleteTrashItem(deleteTarget.entityType, deleteTarget._id);
      if (!result.success) {
        error(result.error);
        return;
      }
      success(`"${deleteTarget.name}" eliminado permanentemente`);
      await loadItems();
      setDeleteTarget(null);
    } catch {
      error('Error al eliminar');
    } finally {
      setDeleting(false);
    }
  };

  const formatDate = (timestamp: number) => {
    return new Intl.DateTimeFormat('es-AR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  };

  const getDaysRemaining = (deletedAt: number) => {
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    const remaining = deletedAt + thirtyDays - Date.now();
    const days = Math.ceil(remaining / (24 * 60 * 60 * 1000));
    return Math.max(0, days);
  };

  // Group items by entity type
  const groupedItems = (trashItems || []).reduce((acc, item) => {
    if (!acc[item.entityType]) {
      acc[item.entityType] = [];
    }
    acc[item.entityType].push(item);
    return acc;
  }, {} as Record<EntityType, TrashItem[]>);

  const entityTypes = Object.keys(groupedItems) as EntityType[];

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>Papelera</h1>
          <p className={styles.subtitle}>
            Los elementos eliminados se conservan por 30 días antes de ser eliminados permanentemente
          </p>
        </div>
      </div>

      {(trashItems?.length || 0) === 0 ? (
        <Card>
          <CardContent className={styles.emptyState}>
            <span className={`material-icons ${styles.emptyIcon}`}>delete_outline</span>
            <p>{loadFailed ? LOAD_ERROR : 'La papelera está vacía'}</p>
          </CardContent>
        </Card>
      ) : (
        <div className={styles.groups}>
          {entityTypes.map((entityType) => (
            <Card key={entityType}>
              <CardHeader
                title={ENTITY_LABELS[entityType]}
                description={`${groupedItems[entityType].length} elemento(s)`}
              />
              <CardContent className={styles.itemList}>
                {groupedItems[entityType].map((item) => {
                  const daysRemaining = getDaysRemaining(item.deletedAt);
                  return (
                    <div key={item._id} className={styles.item}>
                      <div className={styles.itemIcon}>
                        <span className="material-icons">{ENTITY_ICONS[item.entityType]}</span>
                      </div>
                      <div className={styles.itemInfo}>
                        <span className={styles.itemName}>{item.name}</span>
                        <span className={styles.itemMeta}>
                          Eliminado {formatDate(item.deletedAt)}
                          {item.deletedByName && ` por ${item.deletedByName}`}
                        </span>
                        <span className={`${styles.countdown} ${daysRemaining <= 7 ? styles.urgent : ''}`}>
                          {daysRemaining === 0
                            ? 'Se eliminará hoy'
                            : `Se eliminará en ${daysRemaining} día${daysRemaining === 1 ? '' : 's'}`}
                        </span>
                      </div>
                      <div className={styles.itemActions}>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleRestore(item)}
                          loading={restoring === item._id}
                          disabled={restoring !== null}
                        >
                          Restaurar
                        </Button>
                        <Button
                          variant="dangerSoft"
                          size="sm"
                          onClick={() => setDeleteTarget(item)}
                          disabled={restoring !== null}
                        >
                          Eliminar
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handlePermanentDelete}
        title="Eliminar permanentemente"
        message={`¿Estás seguro de que deseas eliminar "${deleteTarget?.name}" permanentemente? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar permanentemente"
        variant="danger"
        loading={deleting}
      />
    </div>
  );
};
