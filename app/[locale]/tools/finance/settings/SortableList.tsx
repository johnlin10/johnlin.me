'use client'

import { useId, type ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { CSS } from '@dnd-kit/utilities'
import style from '../finance.module.scss'

type Props<T> = {
  items: T[]
  onReorder: (ids: string[]) => void
  render: (item: T) => ReactNode
  handleLabel: (item: T) => string
}

/**
 * 拖動把手調整順序的列表（dnd-kit）。滑鼠、觸控都能拖；把手聚焦後按空白鍵拿起、上下鍵移動。
 * @param props.items 目前的順序
 * @param props.onReorder 放開後的新順序（id 由前到後）
 * @param props.render 每一列把手右邊的內容
 * @param props.handleLabel 把手的無障礙名稱
 */
export default function SortableList<T extends { id: string }>({
  items,
  onReorder,
  render,
  handleLabel,
}: Props<T>) {
  const sensors = useSensors(
    // 移動幾像素才算拖，免得點把手就觸發
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const ids = items.map((item) => item.id)
  // 固定 id，伺服器和瀏覽器產生的無障礙描述才對得上
  const dndId = useId()

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onReorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className={style.list}>
          {items.map((item) => (
            <SortableRow key={item.id} id={item.id} label={handleLabel(item)}>
              {render(item)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

/**
 * 一列：把手加內容，拖動時整列跟著移。
 * @param props.id 這列的 id
 * @param props.label 把手的無障礙名稱
 * @param props.children 把手右邊的內容
 */
function SortableRow({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id })
  return (
    <li
      ref={setNodeRef}
      className={style.sortRow}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={style.handle}
        aria-label={label}
        {...attributes}
        {...listeners}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="3" r="1.2" />
          <circle cx="9" cy="3" r="1.2" />
          <circle cx="5" cy="7" r="1.2" />
          <circle cx="9" cy="7" r="1.2" />
          <circle cx="5" cy="11" r="1.2" />
          <circle cx="9" cy="11" r="1.2" />
        </svg>
      </button>
      {children}
    </li>
  )
}
