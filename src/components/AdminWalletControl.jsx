// Dashboard UI updated for Name & Phone based transactions
function AdminWalletControl() {
  return (
    <div className='p-4'>
      <h3>إدارة الأرصدة - باسم اللاعب ورقم الهاتف</h3>
      <input type='text' placeholder='اسم اللاعب داخل اللعبة' id='playerName' />
      <input type='text' placeholder='رقم الهاتف' id='playerPhone' />
      <input type='number' placeholder='المبلغ' id='amount' />
      <button>تنفيذ العملية</button>
    </div>
  );
}