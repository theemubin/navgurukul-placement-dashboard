import { useCallback, useEffect, useRef, useState } from 'react';
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';

const STAGE_COLORS = {
  blue: { column: 'bg-blue-50 border-blue-200', header: 'bg-blue-500' },
  pink: { column: 'bg-pink-50 border-pink-200', header: 'bg-pink-500' },
  purple: { column: 'bg-purple-50 border-purple-200', header: 'bg-purple-500' },
  yellow: { column: 'bg-yellow-50 border-yellow-200', header: 'bg-yellow-500' },
  green: { column: 'bg-green-50 border-green-200', header: 'bg-green-500' },
  emerald: { column: 'bg-emerald-50 border-emerald-200', header: 'bg-emerald-500' },
  orange: { column: 'bg-orange-50 border-orange-200', header: 'bg-orange-500' },
  red: { column: 'bg-red-50 border-red-200', header: 'bg-red-500' },
  gray: { column: 'bg-gray-100 border-gray-200', header: 'bg-gray-500' },
  indigo: { column: 'bg-indigo-50 border-indigo-200', header: 'bg-indigo-500' }
};

// Cards whose stage matches no configured column land here instead of disappearing.
export const UNMATCHED_STAGE_ID = '__unmatched';
const UNMATCHED_STAGE = { id: UNMATCHED_STAGE_ID, label: 'Other', color: 'indigo', dropDisabled: true };

/**
 * Generic horizontal board.
 *
 * renderCard(application, { dragHandleProps, isDragging }) — when `customDragHandle` is true the card
 * must spread `dragHandleProps` on its own handle element, so buttons and inputs inside the card do
 * not start a drag. Otherwise the whole card is the handle.
 */
const KanbanBoard = ({
  applications,
  stages,
  getStageId,
  getApplicationId,
  renderCard,
  onDragEnd,
  heading,
  description,
  readOnlyMessage,
  toolbar,
  customDragHandle = false
}) => {
  const canDrag = typeof onDragEnd === 'function';
  const scrollerRef = useRef(null);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const applicationsByStage = stages.reduce((grouped, stage) => {
    grouped[stage.id] = [];
    return grouped;
  }, {});
  const unmatched = [];

  applications.forEach((application) => {
    const stageId = getStageId(application);
    if (applicationsByStage[stageId]) {
      applicationsByStage[stageId].push(application);
    } else {
      unmatched.push(application);
    }
  });

  const visibleStages = unmatched.length > 0 ? [...stages, UNMATCHED_STAGE] : stages;
  applicationsByStage[UNMATCHED_STAGE_ID] = unmatched;

  const updateScrollHint = useCallback(() => {
    const element = scrollerRef.current;
    if (!element) return;
    setCanScrollRight(element.scrollLeft + element.clientWidth < element.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollHint();
    const element = scrollerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateScrollHint);
    observer.observe(element);
    return () => observer.disconnect();
  }, [updateScrollHint, visibleStages.length]);

  return (
    <section className="overflow-hidden rounded-[1.5rem] border border-gray-100 bg-white shadow-lg shadow-gray-100/50">
      {(heading || toolbar || readOnlyMessage) && (
        <div className="flex flex-col gap-3 border-b border-gray-100 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6">
          <div>
            {heading && <h2 className="text-lg font-black tracking-tight text-gray-900 sm:text-xl">{heading}</h2>}
            {description && <p className="mt-1 text-xs font-medium text-gray-400 sm:text-sm">{description}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {readOnlyMessage && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
                {readOnlyMessage}
              </span>
            )}
            {toolbar}
          </div>
        </div>
      )}

      <DragDropContext onDragEnd={onDragEnd || (() => {})}>
        <div className="relative">
          <div
            ref={scrollerRef}
            onScroll={updateScrollHint}
            className="flex snap-x snap-proximity gap-3 overflow-x-auto scroll-px-5 px-5 py-4 md:gap-4 md:px-6 md:py-5"
          >
            {visibleStages.map((stage) => {
              const colors = STAGE_COLORS[stage.color] || STAGE_COLORS.gray;
              const stageApplications = applicationsByStage[stage.id] || [];
              const dropDisabled = !canDrag || stage.dropDisabled;

              return (
                <section
                  key={stage.id}
                  className={`w-[80vw] max-w-[260px] shrink-0 snap-start overflow-hidden rounded-xl border sm:w-[240px] ${colors.column}`}
                  aria-label={`${stage.label} applications`}
                >
                  <header className={`${colors.header} flex items-center justify-between px-3.5 py-2.5 text-white`}>
                    <h3 className="text-sm font-bold">{stage.label}</h3>
                    <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">{stageApplications.length}</span>
                  </header>
                  {!canDrag ? (
                    <div className="min-h-[220px] max-h-[480px] space-y-3 overflow-y-auto p-2.5">
                      {stageApplications.length === 0 ? (
                        <p className="py-10 text-center text-xs font-medium text-gray-400">No applications</p>
                      ) : (
                        stageApplications.map((application) => (
                          <div key={getApplicationId(application)}>
                            {renderCard(application, { dragHandleProps: null, isDragging: false })}
                          </div>
                        ))
                      )}
                    </div>
                  ) : (
                  <Droppable droppableId={stage.id} isDropDisabled={dropDisabled}>
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`min-h-[220px] max-h-[480px] overflow-y-auto p-2.5 transition-colors ${
                          snapshot.isDraggingOver ? 'bg-primary-50/70' : ''
                        }`}
                      >
                        {stageApplications.length === 0 ? (
                          <p className="py-10 text-center text-xs font-medium text-gray-400">
                            {dropDisabled ? 'No applications' : 'Drop an application here'}
                          </p>
                        ) : (
                          stageApplications.map((application, index) => (
                            <Draggable
                              key={getApplicationId(application)}
                              draggableId={String(getApplicationId(application))}
                              index={index}
                              isDragDisabled={Boolean(stage.dropDisabled)}
                            >
                              {(draggableProvided, draggableSnapshot) => (
                                <div
                                  ref={draggableProvided.innerRef}
                                  {...draggableProvided.draggableProps}
                                  {...(!customDragHandle ? draggableProvided.dragHandleProps : {})}
                                  className={`mb-3 ${!customDragHandle ? 'cursor-grab active:cursor-grabbing' : ''} ${
                                    draggableSnapshot.isDragging ? 'rounded-xl shadow-lg ring-2 ring-primary-500' : ''
                                  }`}
                                >
                                  {renderCard(application, {
                                    dragHandleProps: customDragHandle ? draggableProvided.dragHandleProps : null,
                                    isDragging: draggableSnapshot.isDragging
                                  })}
                                </div>
                              )}
                            </Draggable>
                          ))
                        )}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                  )}
                </section>
              );
            })}
          </div>
          {canScrollRight && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-white to-transparent"
            />
          )}
        </div>
      </DragDropContext>
    </section>
  );
};

export default KanbanBoard;
