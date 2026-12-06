// Embeds the program icon and version info into the Windows .exe.
fn main() {
    println!("cargo:rerun-if-changed=halcyon.rc");
    println!("cargo:rerun-if-changed=../shared/halcyon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        embed_resource::compile("halcyon.rc", embed_resource::NONE).manifest_optional().unwrap();
    }
}
