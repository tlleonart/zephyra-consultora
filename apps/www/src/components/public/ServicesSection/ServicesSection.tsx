"use client";

import { useQuery } from "convex/react";
import { api } from "@zephyra/convex/_generated/api";
import { cn } from "@zephyra/utils";
import styles from "./ServicesSection.module.css";
import { Skeleton } from "@zephyra/ui";

/** Services in each block of the loading state. */
const LOADING_BLOCKS = [2, 2, 3];

function getBalancedColumns(count: number): number {
  if (count <= 3) return count;
  if (count === 4) return 2;
  return 3;
}

const listStyle = (serviceCount: number) =>
  ({
    "--service-columns": getBalancedColumns(serviceCount),
  }) as React.CSSProperties;

/** The first two blocks share a row. The rest, or a lone block, are full width. */
const blockClass = (index: number, total: number) =>
  cn(styles.block, (total === 1 || index >= 2) && styles.blockWide);

export const ServicesSection = () => {
  const blocks = useQuery(api.serviceBlocks.listPublic);

  const isLoading = blocks === undefined;

  return (
    <section id="servicios" className={styles.section}>
      <div className={styles.container}>
        <h2 className={styles.title}>Nuestros Servicios</h2>
        <p className={styles.intro}>
          Diseñamos soluciones a medida para que cada organización pueda
          integrar el impacto social y ambiental en el corazón de su
          estrategia.
        </p>

        {isLoading ? (
          <div className={styles.blockList}>
            {LOADING_BLOCKS.map((serviceCount, index) => (
              <div
                key={index}
                className={blockClass(index, LOADING_BLOCKS.length)}
              >
                <div className={styles.blockHeader}>
                  <Skeleton width="50%" height={28} />
                  <Skeleton width="70%" height={18} />
                </div>
                <div
                  className={styles.serviceList}
                  style={listStyle(serviceCount)}
                >
                  {Array.from({ length: serviceCount }, (_, n) => (
                    <div key={n} className={styles.service}>
                      <Skeleton
                        width={40}
                        height={40}
                        borderRadius="50%"
                        style={{ flexShrink: 0 }}
                      />
                      <div className={styles.serviceText}>
                        <Skeleton width="70%" height={24} />
                        <Skeleton
                          width="100%"
                          height={48}
                          style={{ marginTop: 8 }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : blocks && blocks.length > 0 ? (
          <div className={styles.blockList}>
            {blocks.map((block, index) => (
              <div key={block._id} className={blockClass(index, blocks.length)}>
                <div className={styles.blockHeader}>
                  <h3 className={styles.blockTitle}>{block.title}</h3>
                  {block.subtitle && (
                    <p className={styles.blockSubtitle}>{block.subtitle}</p>
                  )}
                </div>
                {block.services.length > 0 && (
                  // Safari drops the list semantics of a <ul> with no bullets
                  // unless it has an explicit role.
                  <ul
                    role="list"
                    className={styles.serviceList}
                    style={listStyle(block.services.length)}
                  >
                    {block.services.map((service) => (
                      <li key={service._id} className={styles.service}>
                        <div className={styles.serviceIcon} aria-hidden="true">
                          <span className="material-icons">
                            {service.iconName}
                          </span>
                        </div>
                        <div className={styles.serviceText}>
                          <h4 className={styles.serviceTitle}>
                            {service.title}
                          </h4>
                          <p className={styles.serviceDescription}>
                            {service.description}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.emptyMessage}>
            Proximamente compartiremos nuestros servicios.
          </p>
        )}
      </div>
    </section>
  );
};
