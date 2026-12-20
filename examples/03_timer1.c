/*
 * PIC24 Lab - Timer1 Interrupt Heartbeat
 *
 * Timer1 ticks at 4 Hz:
 *   Fcy = 23.03 MIPS, prescaler 1:256, PR1 = 22491 -> 23,031,250 / (256 * 22492) = 4.000 Hz
 * The interrupt toggles LED D0 (RB0) and the main loop reports every tick on UART1.
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF

static volatile unsigned long ticks = 0;
static volatile unsigned int tick_flag = 0;

static void uart_puts(const char *s)
{
    while (*s) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)*s++;
    }
}

static void uart_putdec(unsigned long v)
{
    char buf[12];
    int i = 0;
    if (v == 0) buf[i++] = '0';
    while (v) { buf[i++] = (char)('0' + (v % 10)); v /= 10; }
    while (i) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)buf[--i];
    }
}

void __attribute__((interrupt, auto_psv)) _T1Interrupt(void)
{
    IFS0bits.T1IF = 0;
    LATBbits.LATB0 ^= 1;            /* heartbeat LED D0 */
    ticks++;
    tick_flag = 1;
}

int main(void)
{
    AD1PCFGL = 0x1E3F;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    RPOR7bits.RP14R = 3;
    RPINR18bits.U1RXR = 15;
    __builtin_write_OSCCONL(OSCCON | 0x40);

    TRISBbits.TRISB0 = 0;
    LATBbits.LATB0 = 0;

    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    T1CON = 0x0000;
    TMR1 = 0;
    PR1 = 22491;                    /* 4 Hz with the 1:256 prescaler */
    IPC0bits.T1IP = 4;
    IFS0bits.T1IF = 0;
    IEC0bits.T1IE = 1;
    T1CON = 0x8030;                 /* TON = 1, TCKPS = 11 (1:256) */

    uart_puts("Timer1 heartbeat started (4 Hz).\r\n");

    for (;;) {
        if (tick_flag) {
            tick_flag = 0;
            uart_puts("T1 tick #");
            uart_putdec(ticks);
            uart_puts("  D0 toggled\r\n");
        }
    }
}
