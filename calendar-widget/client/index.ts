/**
 * Browser side of the calendar: fills in the shown month's name and days, and pages through months.
 */

import type { WidgetClient } from '../../vendor-types.js';

const DAYS_PER_WEEK = 7;
// Weeks start on Monday. getDay() counts from Sunday, so Monday's 1 becomes column 0.
const MONDAY_INDEX = 1;
// 2024-01-01 was a Monday, so the 7 days from it name the weekday columns in order.
const FIRST_MONDAY = new Date(2024, 0, 1);

interface CalendarElements {
    month: HTMLElement;
    year: HTMLElement;
    weekdays: HTMLElement;
    weeks: HTMLElement;
    previousButton: HTMLButtonElement;
    nextButton: HTMLButtonElement;
}

const mount: WidgetClient = (element) => {
    const calendar = element.querySelector<HTMLElement>('[data-calendar]');
    const elements = calendar && findCalendarElements(calendar);

    if (!calendar || !elements) return;

    const locale = calendar.dataset.locale || undefined;
    // Apart, so the year can be quieter than the month
    const monthFormat = new Intl.DateTimeFormat(locale, { month: 'long' });
    const yearFormat = new Intl.DateTimeFormat(locale, { year: 'numeric' });
    // The first of the shown month. Only its year and month matter.
    let shownMonth = firstOfMonth(new Date());

    const showMonth = () => {
        elements.month.textContent = monthFormat.format(shownMonth);
        elements.year.textContent = yearFormat.format(shownMonth);
        elements.weeks.replaceChildren(
            ...createWeekRows(shownMonth, new Date()),
        );
    };

    elements.previousButton.addEventListener('click', () => {
        shownMonth = addMonths(shownMonth, -1);
        showMonth();
    });
    elements.nextButton.addEventListener('click', () => {
        shownMonth = addMonths(shownMonth, 1);
        showMonth();
    });

    elements.weekdays.replaceChildren(...createWeekdayHeaders(locale));
    showMonth();
};

export default mount;

function findCalendarElements(
    calendar: HTMLElement,
): CalendarElements | undefined {
    const month = calendar.querySelector<HTMLElement>('[data-calendar-month]');
    const year = calendar.querySelector<HTMLElement>('[data-calendar-year]');
    const weekdays = calendar.querySelector<HTMLElement>(
        '[data-calendar-weekdays]',
    );
    const weeks = calendar.querySelector<HTMLElement>('[data-calendar-weeks]');
    const previousButton = calendar.querySelector<HTMLButtonElement>(
        '[data-calendar-action="previous"]',
    );
    const nextButton = calendar.querySelector<HTMLButtonElement>(
        '[data-calendar-action="next"]',
    );

    if (
        !month ||
        !year ||
        !weekdays ||
        !weeks ||
        !previousButton ||
        !nextButton
    )
        return undefined;

    return { month, year, weekdays, weeks, previousButton, nextButton };
}

function createWeekdayHeaders(locale: string | undefined): HTMLElement[] {
    const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short' });

    return Array.from({ length: DAYS_PER_WEEK }, (_, columnIndex) => {
        const header = document.createElement('th');

        header.textContent = weekdayFormat.format(
            addDays(FIRST_MONDAY, columnIndex),
        );

        return header;
    });
}

/**
 * One row per week of the month, with empty cells before its first day and after its last.
 */
function createWeekRows(monthStart: Date, today: Date): HTMLTableRowElement[] {
    const leadingEmptyCells = weekdayColumnOf(monthStart);
    const daysInMonth = daysInMonthOf(monthStart);
    const weekCount = Math.ceil(
        (leadingEmptyCells + daysInMonth) / DAYS_PER_WEEK,
    );

    return Array.from({ length: weekCount }, (_, weekIndex) => {
        const row = document.createElement('tr');

        for (let columnIndex = 0; columnIndex < DAYS_PER_WEEK; columnIndex++) {
            const dayOfMonth =
                weekIndex * DAYS_PER_WEEK + columnIndex - leadingEmptyCells + 1;
            const isInMonth = dayOfMonth >= 1 && dayOfMonth <= daysInMonth;

            const cell = isInMonth
                ? createDayCell(monthStart, dayOfMonth, today)
                : document.createElement('td');

            row.append(cell);
        }

        return row;
    });
}

function createDayCell(
    monthStart: Date,
    dayOfMonth: number,
    today: Date,
): HTMLTableCellElement {
    const cell = document.createElement('td');
    // A column's width follows the widget's, so the number sits in a square of its own
    const number = document.createElement('span');
    const day = new Date(
        monthStart.getFullYear(),
        monthStart.getMonth(),
        dayOfMonth,
    );

    number.className = 'calendar-day';
    number.textContent = String(dayOfMonth);
    cell.append(number);

    if (isSameDay(day, today)) {
        cell.classList.add('is-today');
        cell.setAttribute('aria-current', 'date');
    }

    return cell;
}

function weekdayColumnOf(date: Date): number {
    return (date.getDay() - MONDAY_INDEX + DAYS_PER_WEEK) % DAYS_PER_WEEK;
}

function daysInMonthOf(monthStart: Date): number {
    // Day 0 of the next month is the last day of this one.
    return new Date(
        monthStart.getFullYear(),
        monthStart.getMonth() + 1,
        0,
    ).getDate();
}

function firstOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(monthStart: Date, months: number): Date {
    return new Date(
        monthStart.getFullYear(),
        monthStart.getMonth() + months,
        1,
    );
}

function addDays(date: Date, days: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function isSameDay(first: Date, second: Date): boolean {
    return (
        first.getFullYear() === second.getFullYear() &&
        first.getMonth() === second.getMonth() &&
        first.getDate() === second.getDate()
    );
}
