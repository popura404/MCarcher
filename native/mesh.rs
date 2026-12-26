//! 16³ section with a 1-block halo. No allocation or copying inside the kernel.
//! Emit compact greedy rectangles as [xyz+face, width+height, RGB] words.
#![no_std]
use core::ptr::addr_of_mut;
#[panic_handler] fn panic(_: &core::panic::PanicInfo) -> ! {core::arch::wasm32::unreachable()}
const N:usize=18*18*18;
static mut SRC:[u32;N]=[0;N];
static mut DST:[u32;4096*6*3]=[0;4096*6*3];
#[no_mangle] pub extern "C" fn src()->*mut u32{addr_of_mut!(SRC).cast()}
#[no_mangle] pub extern "C" fn dst()->*mut u32{addr_of_mut!(DST).cast()}
// axes: X, Y, Z. stride matches Anvil's order X Z Y.
#[no_mangle] pub unsafe extern "C" fn mesh()->usize{
    let input=&*core::ptr::addr_of!(SRC);
    let out=&mut *addr_of_mut!(DST);
    let mut size=0;
    let steps=[1,324,18];
    let mut mask=[0u32;256];
    for face in 0..6 {
        let axis=face>>1;
        let a=(axis+1)%3;
        let b=(axis+2)%3;
        for k in 0..16 {
            let layer=343+k*steps[axis];
            let mut active=false;
            for j in 0..16 {
                let row=layer+j*steps[b];
                for i in 0..16 {
                    let p=row+i*steps[a];
                    let nb=if face&1==0{p-steps[axis]}else{p+steps[axis]};
                    let c=if input[p]!=0 && input[nb]==0 {input[p]}else{0};
                    mask[i+16*j]=c;active|=c!=0;
                }
            }
            if !active {continue}
            for j in 0..16 {
                let mut i=0;
                while i<16 {
                    let p=i+16*j;
                    let c=mask[p];
                    if c==0 {i+=1;continue}
                    let mut w=1;
                    while i+w<16 && mask[p+w]==c {w+=1;}
                    let mut h=1;
                    'rows:while j+h<16 {
                        for x in 0..w {if mask[p+x+h*16]!=c {break 'rows}}
                        h+=1;
                    }
                    for y in 1..h {for x in 0..w {mask[p+x+y*16]=0;}}
                    let mut xyz=[0;3];xyz[axis]=k+(face&1);xyz[a]=i;xyz[b]=j;
                    out[size]=(xyz[0]|xyz[1]<<8|xyz[2]<<16|face<<24) as u32;
                    out[size+1]=(w|(h<<8)) as u32;out[size+2]=c;size+=3;
                    i+=w;
                }
            }
        }
    }
    size
}
