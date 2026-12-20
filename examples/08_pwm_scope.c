/*
 * PIC24 Lab - Dual PWM and Logic Analyzer
 *
 * Timer2 runs at 1000 Hz with the 1:8 prescaler:
 *   Fcy 23,031,250 / 8 / (PR2 + 1) = 1000.01 Hz with PR2 = 2878
 * OC1 (RP13 / RB13, pin 24) stays at 25 % duty.
 * OC2 (RP6 / RB6, pin 15) slowly ramps its duty between ~14 % and ~90 %.
 *
 * Open the Scope tab and select OC1 and OC2 to see both waveforms.
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF

static void uart_puts(const char *s)
{
    while (*s) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)*s++;
    }
}

int main(void)
{
    unsigned int duty = 430;
    int step = 43;
    volatile unsigned long delay;

    AD1PCFGL = 0x1E3F;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    RPOR6bits.RP13R = 18;           /* OC1 -> RP13 (RB13, pin 24) */
    RPOR3bits.RP6R  = 19;           /* OC2 -> RP6  (RB6, LED D6)  */
    RPOR7bits.RP14R = 3;            /* U1TX -> RP14 */
    RPINR18bits.U1RXR = 15;         /* U1RX <- RP15 */
    __builtin_write_OSCCONL(OSCCON | 0x40);

    TRISBbits.TRISB13 = 0;
    TRISBbits.TRISB6 = 0;

    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    PR2 = 2878;                     /* 1 kHz PWM period with 1:8 prescaler */
    TMR2 = 0;

    OC1RS = 720;  OC1R = 720;  OC1CON = 0x0006;   /* 720 / 2879 = 25.0 % */
    OC2RS = duty; OC2R = duty; OC2CON = 0x0006;

    T2CON = 0x8010;                 /* TON = 1, TCKPS = 01 (1:8) */

    uart_puts("Dual PWM running at 1 kHz. Open Scope and select OC1 / OC2.\r\n");

    for (;;) {
        for (delay = 0; delay < 600000; delay++) { }
        duty = (unsigned int)((int)duty + step);
        if (duty >= 2600) { duty = 2600; step = -43; }
        else if (duty <= 430) { duty = 430; step = 43; }
        OC2RS = duty;
    }
}
