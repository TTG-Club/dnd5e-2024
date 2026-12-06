import {
  VISION_DIAL_CENTER,
  VISION_DIAL_FORWARD_DEGREES,
  VISION_DIAL_RADIUS,
} from '../constants';

/**
 * Точка на окружности схемы угла обзора.
 *
 * @param degrees - угол от оси вправо, по часовой стрелке
 * @returns координаты точки строкой для атрибута пути
 */
function getDialPoint(degrees: number): string {
  const radians = (degrees * Math.PI) / 180;
  const pointX = VISION_DIAL_CENTER + VISION_DIAL_RADIUS * Math.cos(radians);
  const pointY = VISION_DIAL_CENTER + VISION_DIAL_RADIUS * Math.sin(radians);

  return `${pointX.toFixed(2)} ${pointY.toFixed(2)}`;
}

/**
 * Путь сектора обзора на схеме: от центра к краю, дугой и обратно. Полный
 * круг этим путём не нарисовать — у дуги совпали бы начало и конец.
 *
 * @param angle - ширина сектора в градусах, меньше полного круга
 * @returns значение атрибута `d`
 */
export function buildVisionSectorPath(angle: number): string {
  const half = angle / 2;
  const largeArc = angle > 180 ? 1 : 0;

  return [
    `M ${VISION_DIAL_CENTER} ${VISION_DIAL_CENTER}`,
    `L ${getDialPoint(VISION_DIAL_FORWARD_DEGREES - half)}`,
    `A ${VISION_DIAL_RADIUS} ${VISION_DIAL_RADIUS} 0 ${largeArc} 1 ${getDialPoint(VISION_DIAL_FORWARD_DEGREES + half)}`,
    'Z',
  ].join(' ');
}
